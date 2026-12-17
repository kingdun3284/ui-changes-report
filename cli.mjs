#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { acquireLock, cacheDirFor, removeBaseline } from './lib/baseline.mjs'
import { capture } from './lib/capture.mjs'
import { stopAll, stopRecorded } from './lib/processes.mjs'
import { serve } from './lib/server.mjs'

const USAGE = `Usage:
  node cli.mjs capture <scenario.mjs> [--type proposal|implementation] [--out <parent>] [--no-fetch]
      Screenshots the scenario's states on the base branch (before) and the checkout (after) and writes
      index.html, report.json and images/ under <parent>/<type> (default implementation).
  node cli.mjs serve <report-dir> [--port <port>]
      Serves a report on 127.0.0.1 and prints its URL. Runs until stopped.
  node cli.mjs clean
      Removes the cached baseline worktree of the current checkout.

Run capture and clean from inside the project's checkout.`

async function main() {
    const { positionals, values } = parseArgs({
        allowPositionals: true,
        options: {
            out: { type: 'string' },
            type: { type: 'string' },
            port: { type: 'string' },
            'no-fetch': { type: 'boolean' },
            help: { type: 'boolean', short: 'h' },
        },
    })
    const [command, target] = positionals
    if (values.help || !command) {
        console.log(USAGE)
        return
    }
    if (command === 'capture') {
        if (!target) throw new Error(`capture needs a scenario file.\n\n${USAGE}`)
        const { out } = await capture({
            root: projectRoot(),
            scenarioFile: target,
            type: values.type,
            outDir: values.out,
            fetchBase: !values['no-fetch'],
        })
        console.log(out)
    } else if (command === 'serve') {
        if (!target || !existsSync(resolve(target, 'index.html')))
            throw new Error(`serve needs a report folder.\n\n${USAGE}`)
        const { url } = await serve(resolve(target), values.port ? Number(values.port) : undefined)
        console.log(url)
    } else if (command === 'clean') {
        const root = projectRoot()
        // Takes the capture lock, so clean never removes the baseline or servers of a capture that is running.
        const lock = await acquireLock(root)
        try {
            await stopRecorded(join(cacheDirFor(root), 'processes.json'), (message) =>
                console.error(`[ui-changes-report] ${message}`),
            )
            await removeBaseline(root)
        } finally {
            await lock.release()
        }
    } else {
        throw new Error(`Unknown command "${command}".\n\n${USAGE}`)
    }
}

function projectRoot() {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
}

let exiting = false
async function exit(code, message) {
    if (exiting) return
    exiting = true
    if (message) console.error(`[ui-changes-report] ${message}`)
    await stopAll()
    process.exit(code)
}

for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129],
]) {
    process.once(signal, () => exit(code))
}
process.on('unhandledRejection', (error) => exit(1, `Unexpected error: ${error?.stack ?? error}`))
process.on('uncaughtException', (error) => exit(1, `Unexpected error: ${error?.stack ?? error}`))

main().catch((error) => exit(1, error.message))
