import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { record, track, unrecord } from './processes.mjs'

const run = promisify(execFile)

// Git and the install run as tracked children, so a capture stopped by a signal stops them too instead of leaving them
// writing into the baseline.
export async function git(cwd, ...args) {
    const pending = run('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 })
    track(pending.child)
    const { stdout } = await pending
    return stdout.trim()
}

/** The folder that holds the cached state of the tool for one checkout. Outside the checkout, so no tool scans it. */
export function cacheDirFor(root) {
    const base = process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
    const key = createHash('sha256').update(root).digest('hex').slice(0, 10)
    return join(base, 'ui-changes-report', `${basename(root)}-${key}`)
}

/** Fetches the base branch so the before side is what that branch holds now, and returns its commit. */
export async function resolveBase(
    root,
    baseRef,
    { fetch = true, log = (message) => console.error(`[ui-changes-report] ${message}`) } = {},
) {
    const slash = baseRef.indexOf('/')
    if (fetch && slash > 0) {
        try {
            await git(root, 'fetch', '--quiet', baseRef.slice(0, slash), baseRef.slice(slash + 1))
        } catch (error) {
            log(`git fetch failed, using the local ${baseRef}: ${firstLine(error)}`)
        }
    }
    return git(root, 'rev-parse', `${baseRef}^{commit}`)
}

/**
 * A detached worktree of `commit` with its dependencies installed, so the before app renders the base branch's code,
 * including the base branch's version of every workspace package it imports. The worktree has its own install, so the
 * workspace links inside its node_modules point at its own packages, never at the checkout's.
 *
 * One baseline is kept per checkout. It is reused while the commit is unchanged. When the commit moves but the files in
 * `installKeyPaths` (the lockfile, patches) are unchanged, the worktree checks out the new commit and keeps its
 * install; otherwise it is recreated and installed again.
 */
export async function ensureBaseline({
    root,
    commit,
    install,
    installKeyPaths,
    log = (message) => console.error(`[ui-changes-report] ${message}`),
}) {
    const cacheDir = cacheDirFor(root)
    const dir = join(cacheDir, 'baseline')
    const stateFile = join(cacheDir, 'baseline.json')
    await mkdir(cacheDir, { recursive: true })
    const commonDir = await git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    const installKey = await installKeyFor(root, commit, installKeyPaths)
    const state = await readJson(stateFile)

    if (state && existsSync(dir) && (await headOf(dir)) !== undefined) {
        if (state.commit === commit && (await headOf(dir)) === commit) {
            log(`Reusing the baseline at ${short(commit)}`)
            return dir
        }
        if (state.installKey === installKey) {
            log(`Moving the baseline to ${short(commit)}; dependencies are unchanged`)
            await writeFile(stateFile, JSON.stringify({ ...state, commit: undefined }))
            await git(dir, 'checkout', '--quiet', '--force', '--detach', commit)
            await git(dir, 'clean', '-ffdq')
            await writeFile(stateFile, JSON.stringify({ ...state, commit }))
            return dir
        }
    }

    await removeBaseline(root, dir, stateFile)
    log(`Creating the baseline at ${short(commit)} in ${dir}`)
    await git(root, 'worktree', 'add', '--detach', '--force', dir, commit)
    const [command, ...args] = install
    const logFile = join(cacheDir, 'install.log')
    log(`Installing dependencies: ${install.join(' ')} (log: ${logFile})`)
    await runLogged(command, args, dir, logFile)
    await writeFile(stateFile, JSON.stringify({ root, commonDir, commit, installKey }))
    return dir
}

/** Removes the checkout's baseline worktree and its state. */
export async function removeBaseline(root, dir = join(cacheDirFor(root), 'baseline'), stateFile = undefined) {
    if (existsSync(dir)) {
        await git(root, 'worktree', 'remove', '--force', dir).catch(() => undefined)
        await rm(dir, { recursive: true, force: true })
        await git(root, 'worktree', 'prune').catch(() => undefined)
    }
    await rm(stateFile ?? join(cacheDirFor(root), 'baseline.json'), { force: true })
}

/** Removes the cached baselines of checkouts that no longer exist, such as removed task worktrees. */
export async function pruneOrphans({ log = (message) => console.error(`[ui-changes-report] ${message}`) } = {}) {
    const base = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'ui-changes-report')
    const entries = await readdir(base).catch(() => [])
    for (const entry of entries) {
        const cacheDir = join(base, entry)
        const state = await readJson(join(cacheDir, 'baseline.json'))
        if (!state?.root || existsSync(state.root)) continue
        log(`Removing the baseline of ${state.root}, which no longer exists`)
        await rm(cacheDir, { recursive: true, force: true })
        if (state.commonDir && existsSync(state.commonDir)) {
            await run('git', ['--git-dir', state.commonDir, 'worktree', 'prune']).catch(() => undefined)
        }
    }
}

/**
 * Holds the checkout's capture lock until `release` is called, so two captures never change one baseline at once.
 * A lock whose process has died is taken over.
 */
export async function acquireLock(root) {
    const cacheDir = cacheDirFor(root)
    await mkdir(cacheDir, { recursive: true })
    const file = join(cacheDir, 'capture.lock')
    const held = await createLock(file)
    if (held) return held
    const content = await settledLockContent(file)
    const pid = Number(content)
    if (/^\d+$/.test(content) && isAlive(pid)) {
        throw new Error(`A capture (pid ${pid}) is running for ${root}; wait for it to finish or stop it first.`)
    }
    // The lock's process has died. Only the process that creates the takeover folder may replace it, and only while
    // the lock still names that dead process, so two processes finding the same stale lock cannot both take it.
    const takeover = `${file}.takeover`
    try {
        await mkdir(takeover)
    } catch (error) {
        if (error.code !== 'EEXIST') throw error
        // A takeover folder older than a minute belongs to a process that died taking over.
        const age = Date.now() - (await stat(takeover).catch(() => ({ mtimeMs: Date.now() }))).mtimeMs
        if (age > 60_000) await rm(takeover, { recursive: true, force: true })
        throw new Error(`Another process is taking over the capture lock in ${cacheDir}; try again.`)
    }
    try {
        if ((await readFile(file, 'utf8').catch(() => undefined)) === content) await rm(file, { force: true })
        const taken = await createLock(file)
        if (taken) return taken
        throw new Error(`Another process took the capture lock in ${cacheDir}; try again.`)
    } finally {
        await rm(takeover, { recursive: true, force: true })
    }
}

/**
 * The lock file's content once its creator has written it. A lock is created empty and its pid written right after,
 * so empty or non-numeric content means "being created": it is read again for a moment, and counts as stale (returned
 * as it is) only once the file is older than a few seconds. A file that is gone reads as stale too.
 */
export async function settledLockContent(file, { waitMs = 2_000, staleAfterMs = 5_000 } = {}) {
    const deadline = Date.now() + waitMs
    for (;;) {
        const content = await readFile(file, 'utf8').catch(() => undefined)
        if (content === undefined || /^\d+$/.test(content)) return content ?? ''
        const modified = await stat(file).catch(() => undefined)
        if (!modified || Date.now() - modified.mtimeMs > staleAfterMs) return content
        if (Date.now() >= deadline) throw new Error(`The capture lock ${file} is being created; try again.`)
        await new Promise((resolveWait) => setTimeout(resolveWait, 50))
    }
}

/** Creates the lock file exclusively; undefined when it exists. */
async function createLock(file) {
    try {
        await writeFile(file, String(process.pid), { flag: 'wx' })
    } catch (error) {
        if (error.code === 'EEXIST') return undefined
        throw error
    }
    // Released at most once, and only while this process still holds it.
    let held = true
    const release = async () => {
        if (!held) return
        held = false
        if ((await readFile(file, 'utf8').catch(() => '')) === String(process.pid)) await rm(file, { force: true })
    }
    return { release }
}

async function installKeyFor(root, commit, paths) {
    const hash = createHash('sha256')
    for (const path of paths) {
        const object = await git(root, 'rev-parse', `${commit}:${path}`).catch(() => 'missing')
        hash.update(`${path}=${object}\n`)
    }
    return hash.digest('hex')
}

async function headOf(dir) {
    return git(dir, 'rev-parse', 'HEAD').catch(() => undefined)
}

function runLogged(command, args, cwd, logFile) {
    return new Promise((resolveRun, reject) => {
        const log = createWriteStream(logFile, { flags: 'w' })
        const child = track(spawn(command, args, { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }))
        // Recorded like a server, so a capture killed mid-install has the next capture or clean stop the install
        // before it touches the baseline again.
        const recorded = record(child.pid)
        child.stdout.pipe(log)
        child.stderr.pipe(log)
        child.once('error', reject)
        child.once('exit', async (code) => {
            await recorded
            await unrecord(child.pid)
            code === 0 ? resolveRun() : reject(new Error(`${command} ${args.join(' ')} failed; see ${logFile}`))
        })
    })
}

async function readJson(file) {
    try {
        return JSON.parse(await readFile(file, 'utf8'))
    } catch {
        return undefined
    }
}

function isAlive(pid) {
    try {
        process.kill(pid, 0)
        return true
    } catch {
        return false
    }
}

function short(commit) {
    return commit.slice(0, 10)
}

function firstLine(error) {
    return String(error?.stderr || error?.message || error).split('\n')[0]
}
