import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { updateRegistry } from '../lib/processes.mjs'

test('parallel registry changes are applied one after another, leaving valid JSON', async () => {
    const file = join(await mkdtemp(join(tmpdir(), 'ucr-reg-')), 'processes.json')
    await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
            updateRegistry(file, (entries) => [...entries, { pgid: i, command: 'x' }]),
        ),
    )
    const entries = JSON.parse(await readFile(file, 'utf8'))
    assert.deepEqual(
        entries.map((e) => e.pgid).sort((a, b) => a - b),
        Array.from({ length: 20 }, (_, i) => i),
    )
    await updateRegistry(file, (current) => current.filter((e) => e.pgid >= 10))
    assert.equal(JSON.parse(await readFile(file, 'utf8')).length, 10)
})
