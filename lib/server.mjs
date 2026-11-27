import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'

const CONTENT_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
}

/**
 * The report's index.html has no skeleton, because the Artifact host adds one; a browser opening the file from a
 * local server needs it, so the server adds the same minimal one.
 */
export function wrapPage(content) {
    return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
${content}`
}

export function contentTypeFor(path) {
    return CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'
}

/** The file a request path maps to inside `root`, or undefined when it would leave `root`. */
export function resolveRequestPath(root, urlPath) {
    let decoded
    try {
        decoded = decodeURIComponent(urlPath.split('?')[0])
    } catch {
        return undefined
    }
    if (decoded.includes('\0')) return undefined
    const relative = normalize(decoded).replace(/^([/\\])+/, '')
    const file = resolve(root, relative === '' || relative.endsWith(sep) ? join(relative, 'index.html') : relative)
    const base = resolve(root)
    return file === base || file.startsWith(base + sep) ? file : undefined
}

/** A port derived from the folder, so a report keeps the same URL every time it is served. */
export function preferredPort(dir) {
    return 40_000 + (createHash('sha256').update(resolve(dir)).digest().readUInt32BE(0) % 10_000)
}

/**
 * Whether a request's Host header names this server itself. Anything else, such as a DNS name a web page rebound to
 * 127.0.0.1, is refused, so other sites cannot read the report through the visitor's browser.
 */
export function isAllowedHost(host, port) {
    return host === `127.0.0.1:${port}` || host === `localhost:${port}`
}

export function createReportServer(root) {
    const server = createServer(async (request, response) => {
        if (!isAllowedHost(request.headers.host, server.address()?.port)) {
            response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('Forbidden host')
            return
        }
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            response.writeHead(405, { allow: 'GET, HEAD' }).end()
            return
        }
        const file = resolveRequestPath(root, new URL(request.url, 'http://localhost').pathname)
        try {
            if (!file || !(await stat(file)).isFile()) throw new Error('not found')
            let body = await readFile(file)
            if (file === resolve(root, 'index.html')) body = Buffer.from(wrapPage(body.toString('utf8')))
            response.writeHead(200, {
                'content-type': contentTypeFor(file),
                'content-length': body.length,
                'cache-control': 'no-store',
            })
            response.end(request.method === 'HEAD' ? undefined : body)
        } catch {
            response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found')
        }
    })
    return server
}

/** Serves `root` on 127.0.0.1, on `port` or the folder's preferred port, falling back to any free port. */
export async function serve(root, port) {
    const server = createReportServer(root)
    const listen = (p) =>
        new Promise((resolveListen, reject) => {
            server.once('error', reject)
            server.listen(p, '127.0.0.1', () => {
                server.off('error', reject)
                resolveListen()
            })
        })
    try {
        await listen(port ?? preferredPort(root))
    } catch (error) {
        if (port !== undefined || error.code !== 'EADDRINUSE') throw error
        await listen(0)
    }
    return { server, url: `http://127.0.0.1:${server.address().port}/` }
}
