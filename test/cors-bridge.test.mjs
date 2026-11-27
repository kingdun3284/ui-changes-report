import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bridgedResponseHeaders, forwardedRequestHeaders, preflightHeaders } from '../lib/cors-bridge.mjs'

test('the API sees the allowed origin, not the before app’s', () => {
    const headers = forwardedRequestHeaders(
        {
            ':authority': 'x',
            Origin: 'http://127.0.0.1:5001',
            referer: 'http://127.0.0.1:5001/c/home',
            authorization: 'Bearer t',
        },
        'http://127.0.0.1:5173',
    )
    assert.deepEqual(headers, {
        origin: 'http://127.0.0.1:5173',
        referer: 'http://127.0.0.1:5173/',
        authorization: 'Bearer t',
    })
})

test('a request without an origin keeps having none', () => {
    assert.deepEqual(forwardedRequestHeaders({ accept: '*/*' }, 'http://a'), { accept: '*/*' })
})

test('the preflight allows exactly what the page asks for, from the page’s origin', () => {
    const headers = preflightHeaders(
        { 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' },
        'http://127.0.0.1:5001',
    )
    assert.equal(headers['access-control-allow-origin'], 'http://127.0.0.1:5001')
    assert.equal(headers['access-control-allow-credentials'], 'true')
    assert.equal(headers['access-control-allow-methods'], 'POST')
    assert.equal(headers['access-control-allow-headers'], 'authorization,content-type')
})

test('the response admits the page’s origin in place of the one the API allowed', () => {
    const headers = bridgedResponseHeaders(
        {
            'Access-Control-Allow-Origin': 'http://127.0.0.1:5173',
            'content-type': 'application/json',
            vary: 'Origin',
        },
        'http://127.0.0.1:5001',
    )
    assert.deepEqual(headers, {
        'content-type': 'application/json',
        vary: 'Origin',
        'access-control-allow-origin': 'http://127.0.0.1:5001',
        'access-control-allow-credentials': 'true',
    })
    assert.equal(bridgedResponseHeaders({ vary: 'Accept-Encoding' }, 'http://a').vary, 'Accept-Encoding, Origin')
})
