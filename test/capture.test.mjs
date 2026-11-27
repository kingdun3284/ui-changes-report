import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assertOutputFolder, behindWarning } from '../lib/capture.mjs'

test('the behind warning says how far behind the branch is and what to do', () => {
    assert.equal(
        behindWarning(1, 'origin/main'),
        "The branch is 1 commit behind origin/main; merge it before capturing, or the report shows those commits' changes as reverted.",
    )
    assert.match(behindWarning(3, 'origin/main'), /3 commits behind/)
})

test('an output folder is used only when missing, empty or holding an earlier report', async () => {
    const base = await mkdtemp(join(tmpdir(), 'ucr-out-'))
    await assertOutputFolder(join(base, 'missing'))
    await mkdir(join(base, 'empty'))
    await assertOutputFolder(join(base, 'empty'))
    await mkdir(join(base, 'report'))
    await writeFile(join(base, 'report', 'report.json'), JSON.stringify({ generator: 'ui-changes-report' }))
    await assertOutputFolder(join(base, 'report'))
    await mkdir(join(base, 'project'))
    await mkdir(join(base, 'project', '.next'))
    await assert.rejects(assertOutputFolder(join(base, 'project')), /holds no report of this tool/)
    await mkdir(join(base, 'other-json'))
    await writeFile(join(base, 'other-json', 'report.json'), '{"name":"something else"}')
    await assert.rejects(assertOutputFolder(join(base, 'other-json')), /holds no report of this tool/)
})

test('a folder holding only the staging folder of an interrupted capture is reused', async () => {
    const out = await mkdtemp(join(tmpdir(), 'ucr-out-'))
    await mkdir(join(out, '.ui-changes-report-staging'))
    await assertOutputFolder(out)
})
