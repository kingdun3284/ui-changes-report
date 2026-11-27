import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { request } from 'node:http'
import { contentTypeFor, isAllowedHost, resolveRequestPath, serve, wrapPage } from '../lib/server.mjs'

test('the served page gets the skeleton the Artifact host would add', () => {
    const page = wrapPage('<title>T</title>')
    assert.match(page, /^<!doctype html>/)
    assert.match(page, /<meta charset="utf-8">/)
    assert.match(page, /<meta name="viewport" content="[^"]*viewport-fit=cover">/)
    assert.ok(page.endsWith('<title>T</title>'))
})

test('content types follow the extension', () => {
    assert.equal(contentTypeFor('a/b.png'), 'image/png')
    assert.equal(contentTypeFor('a/b.JPG'), 'image/jpeg')
    assert.equal(contentTypeFor('report.json'), 'application/json; charset=utf-8')
    assert.equal(contentTypeFor('x.bin'), 'application/octet-stream')
})

test('requests cannot leave the report folder', () => {
    assert.equal(resolveRequestPath('/r', '/'), '/r/index.html')
    assert.equal(resolveRequestPath('/r', '/images/a.png'), '/r/images/a.png')
    assert.equal(resolveRequestPath('/r', '/../secret'), '/r/secret')
    assert.equal(resolveRequestPath('/r', '/%2e%2e/%2e%2e/secret'), '/r/secret')
    assert.equal(resolveRequestPath('/r', '/%00'), undefined)
})

test('serves the wrapped page and the images as they are', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ucr-'))
    await mkdir(join(dir, 'images'))
    await writeFile(join(dir, 'index.html'), '<title>T</title>')
    await writeFile(join(dir, 'images', 'a.png'), Buffer.from([1, 2, 3]))
    const { server, url } = await serve(dir, 0)
    try {
        const page = await fetch(url)
        assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8')
        assert.match(await page.text(), /^<!doctype html>[\s\S]*<title>T<\/title>$/)
        const image = await fetch(`${url}images/a.png`)
        assert.equal(image.headers.get('content-type'), 'image/png')
        assert.deepEqual([...new Uint8Array(await image.arrayBuffer())], [1, 2, 3])
        assert.equal((await fetch(`${url}missing.png`)).status, 404)
    } finally {
        server.close()
    }
})

test('only requests addressed to the server itself are answered', async () => {
    assert.equal(isAllowedHost('127.0.0.1:4000', 4000), true)
    assert.equal(isAllowedHost('localhost:4000', 4000), true)
    assert.equal(isAllowedHost('attacker.example:4000', 4000), false)
    assert.equal(isAllowedHost('127.0.0.1:4001', 4000), false)
    assert.equal(isAllowedHost(undefined, 4000), false)

    const dir = await mkdtemp(join(tmpdir(), 'ucr-'))
    await writeFile(join(dir, 'index.html'), '<title>T</title>')
    const { server } = await serve(dir, 0)
    try {
        const status = await new Promise((resolveStatus, reject) => {
            const req = request(
                { host: '127.0.0.1', port: server.address().port, path: '/', headers: { host: 'rebound.example' } },
                (response) => {
                    response.resume()
                    resolveStatus(response.statusCode)
                },
            )
            req.once('error', reject)
            req.end()
        })
        assert.equal(status, 403)
    } finally {
        server.close()
    }
})
