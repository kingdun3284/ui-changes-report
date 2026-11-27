// The before app runs on its own port, so an API that allows only the after app's origin would refuse it. The bridge
// intercepts the page's requests to those API origins, sends them from Node with an origin the API allows, and answers
// the page as if the API allowed the page's own origin. Only the browser's CORS check is bypassed; the API still
// authenticates every request as usual.

/**
 * Routes a Playwright browser context's requests to `apiOrigins` through the bridge, presenting them to the API as
 * coming from `allowedOrigin`.
 */
export async function installCorsBridge(context, { apiOrigins, allowedOrigin }) {
    const origins = new Set(apiOrigins.map((origin) => new URL(origin).origin))
    const target = new URL(allowedOrigin).origin
    await context.route(
        (url) => origins.has(url.origin),
        async (route) => {
            try {
                const request = route.request()
                const requestHeaders = await request.allHeaders()
                const pageOrigin = requestHeaders.origin ?? originOfFrame(request)
                if (request.method() === 'OPTIONS') {
                    await route.fulfill({ status: 204, headers: preflightHeaders(requestHeaders, pageOrigin) })
                    return
                }
                const response = await route.fetch({ headers: forwardedRequestHeaders(requestHeaders, target) })
                await route.fulfill({ response, headers: bridgedResponseHeaders(response.headers(), pageOrigin) })
            } catch {
                // A failure here would otherwise reject outside the capture and end the process before its servers
                // stop. An API that is restarting fails the request as a network error would; aborting a route
                // whose page has closed fails too, and is ignored.
                await route.abort('failed').catch(() => undefined)
            }
        },
    )
}

/** Headers sent to the API: the page's own, with the origin and referer of the allowed app. */
export function forwardedRequestHeaders(requestHeaders, allowedOrigin) {
    const headers = {}
    for (const [name, value] of Object.entries(requestHeaders)) {
        const key = name.toLowerCase()
        // HTTP/2 pseudo-headers cannot be sent as ordinary headers.
        if (key.startsWith(':')) continue
        headers[key] = value
    }
    if ('origin' in headers) headers.origin = allowedOrigin
    if ('referer' in headers) headers.referer = `${allowedOrigin}/`
    return headers
}

/** The answer to a CORS preflight: allow exactly what the page asks for, from the page's origin. */
export function preflightHeaders(requestHeaders, pageOrigin) {
    const headers = {
        'access-control-allow-origin': pageOrigin,
        'access-control-allow-credentials': 'true',
        'access-control-allow-methods':
            requestHeaders['access-control-request-method'] ?? 'GET, POST, PUT, PATCH, DELETE',
        'access-control-max-age': '600',
        vary: 'Origin',
    }
    const requested = requestHeaders['access-control-request-headers']
    if (requested) headers['access-control-allow-headers'] = requested
    return headers
}

/** The API's response headers, with CORS headers that admit the page's origin. */
export function bridgedResponseHeaders(responseHeaders, pageOrigin) {
    const headers = {}
    for (const [name, value] of Object.entries(responseHeaders)) {
        const key = name.toLowerCase()
        if (key === 'access-control-allow-origin' || key === 'access-control-allow-credentials') continue
        headers[key] = value
    }
    headers['access-control-allow-origin'] = pageOrigin
    headers['access-control-allow-credentials'] = 'true'
    if (!/(^|,)\s*origin\s*(,|$)/i.test(headers.vary ?? ''))
        headers.vary = headers.vary ? `${headers.vary}, Origin` : 'Origin'
    return headers
}

function originOfFrame(request) {
    try {
        return new URL(request.frame().url()).origin
    } catch {
        return '*'
    }
}
