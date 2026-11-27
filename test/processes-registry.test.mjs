import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { startTime, stopRecorded } from '../lib/processes.mjs'

const wait = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms))

function groupAlive(pgid) {
    try {
        process.kill(-pgid, 0)
        return true
    } catch {
        return false
    }
}

async function startGroup(script) {
    const child = spawn('sh', ['-c', script], { detached: true, stdio: 'ignore' })
    child.unref()
    await wait(200)
    return child.pid
}

async function registry(entries) {
    const file = join(await mkdtemp(join(tmpdir(), 'ucr-registry-')), 'processes.json')
    await writeFile(file, JSON.stringify(entries))
    return file
}

test('a group whose leader has the recorded start time is stopped', async () => {
    const pgid = await startGroup('sleep 30')
    const file = await registry([{ pgid, start: startTime(pgid) }])
    await stopRecorded(file)
    assert.equal(groupAlive(pgid), false)
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), [])
})

test('a pid whose process started at another time is a reused pid: nothing is stopped, the entry is dropped', async () => {
    const pgid = await startGroup('sleep 30')
    try {
        const file = await registry([{ pgid, start: 'Mon Jan  1 00:00:00 2001' }])
        await stopRecorded(file)
        assert.equal(groupAlive(pgid), true)
        assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), [])
    } finally {
        process.kill(-pgid, 'SIGKILL')
    }
})

test('a group whose leader has exited but whose members run is stopped', async () => {
    // The shell starts a sleep in its group and exits, leaving the sleep behind.
    const pgid = await startGroup('sleep 30 & exit 0')
    assert.equal(startTime(pgid), '')
    assert.equal(groupAlive(pgid), true)
    const file = await registry([{ pgid, start: 'Mon Jan  1 00:00:00 2001' }])
    await stopRecorded(file)
    assert.equal(groupAlive(pgid), false)
})

test('an entry without a start time is dropped without stopping anything', async () => {
    const pgid = await startGroup('sleep 30')
    try {
        const file = await registry([{ pgid, command: 'npm ci' }])
        await stopRecorded(file)
        assert.equal(groupAlive(pgid), true)
        assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), [])
    } finally {
        process.kill(-pgid, 'SIGKILL')
    }
})

test('a start time reads the same whatever the locale and timezone of the process reading it', async () => {
    const pgid = await startGroup('sleep 30')
    try {
        const read = (env) =>
            execFileSync(
                process.execPath,
                [
                    '--input-type=module',
                    '-e',
                    `import { startTime } from '${new URL('../lib/processes.mjs', import.meta.url).href}'; process.stdout.write(startTime(${pgid}))`,
                ],
                { encoding: 'utf8', env: { ...process.env, ...env } },
            )
        const plain = read({ LANG: 'C', LC_ALL: 'C', TZ: 'UTC' })
        assert.notEqual(plain, '')
        assert.equal(read({ LANG: 'zh_TW.UTF-8', LC_ALL: 'zh_TW.UTF-8', TZ: 'Asia/Hong_Kong' }), plain)
        assert.equal(startTime(pgid), plain)
    } finally {
        process.kill(-pgid, 'SIGKILL')
    }
})
