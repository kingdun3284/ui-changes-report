import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { acquireLock, cacheDirFor, settledLockContent } from '../lib/baseline.mjs'

process.env.XDG_CACHE_HOME = await mkdtemp(join(tmpdir(), 'ucr-cache-'))
const deadPid = 2 ** 22 + 12345

test('a live lock refuses a second holder', async () => {
    const root = '/project/live'
    const lock = await acquireLock(root)
    await assert.rejects(acquireLock(root), /A capture \(pid \d+\) is running/)
    await lock.release()
    const again = await acquireLock(root)
    await again.release()
})

test('of several processes finding the same stale lock, exactly one takes it', async () => {
    const root = '/project/stale'
    await mkdir(cacheDirFor(root), { recursive: true })
    await writeFile(join(cacheDirFor(root), 'capture.lock'), String(deadPid))
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => acquireLock(root)))
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(await readFile(join(cacheDirFor(root), 'capture.lock'), 'utf8'), String(process.pid))
})

test('releasing removes the lock only while this process holds it', async () => {
    const root = '/project/release'
    const lock = await acquireLock(root)
    const file = join(cacheDirFor(root), 'capture.lock')
    await writeFile(file, String(deadPid))
    await lock.release()
    assert.equal(await readFile(file, 'utf8'), String(deadPid))
})

test('an empty lock is being created: it is waited for, and stale only once old', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ucr-lockfile-'))
    const file = join(dir, 'capture.lock')
    await writeFile(file, '')
    setTimeout(() => writeFile(file, '4321'), 100)
    assert.equal(await settledLockContent(file), '4321')

    await writeFile(file, '')
    await assert.rejects(settledLockContent(file, { waitMs: 100 }), /is being created/)

    const old = new Date(Date.now() - 60_000)
    await utimes(file, old, old)
    assert.equal(await settledLockContent(file, { waitMs: 100 }), '')
})

test('a fresh empty lock is not taken over', async () => {
    const root = '/project/creating'
    await mkdir(cacheDirFor(root), { recursive: true })
    await writeFile(join(cacheDirFor(root), 'capture.lock'), '')
    await assert.rejects(acquireLock(root), /is being created/)
})
