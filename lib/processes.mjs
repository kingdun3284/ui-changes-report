import { execFileSync, spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'

const running = new Set()
const cleanups = new Set()
const afterStop = new Set()
let registry
const recorded = []
// Every change to the registry file goes through this chain, so parallel server starts never interleave writes.
let registryWrites = Promise.resolve()

/**
 * Records the process groups this capture starts in `file`, so a later capture or `clean` can stop groups that a
 * killed capture (SIGKILL, a crash) could not.
 */
export function useProcessRegistry(file) {
    registry = file
}

/** A TCP port on 127.0.0.1 that was free a moment ago. */
export function freePort() {
    return new Promise((resolvePort, reject) => {
        const server = createServer()
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address()
            server.close(() => resolvePort(port))
        })
    })
}

/**
 * Starts a long-running server in its own process group, writing its output to `logFile`, and resolves once `url`
 * answers HTTP. Every server started here is stopped by `stopAll`, which the CLI calls on exit and on signals.
 */
export async function startServer({ command, args = [], cwd, env, url, logFile, timeoutMs = 120_000 }) {
    const log = createWriteStream(logFile, { flags: 'w' })
    const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.pipe(log)
    child.stderr.pipe(log)
    track(child)
    await record(child.pid)
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        if (child.exitCode !== null || child.signalCode !== null) {
            throw new Error(`${command} ${args.join(' ')} stopped before ${url} answered; see ${logFile}`)
        }
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(5_000) })
            if (response.status < 500) return { url, stop: () => stopProcess(child) }
        } catch {
            // Still starting.
        }
        await new Promise((resolveWait) => setTimeout(resolveWait, 250))
    }
    await stopProcess(child)
    throw new Error(`${url} did not answer within ${timeoutMs / 1000} s; see ${logFile}`)
}

/**
 * Has `stopAll` stop a child process, such as an install, together with its process group when it leads one
 * (spawned with `detached: true`).
 */
export function track(child) {
    running.add(child)
    child.once('exit', () => running.delete(child))
    return child
}

/** Runs `fn` in `stopAll`, before the processes stop; used to close the browser. */
export function onStop(fn) {
    cleanups.add(fn)
}

/** Runs `fn` at the end of `stopAll`, once the processes have stopped; used to release the capture lock. */
export function afterStopAll(fn) {
    afterStop.add(fn)
}

export async function stopAll() {
    const pending = [...cleanups]
    cleanups.clear()
    await Promise.all(
        pending.map((fn) =>
            Promise.resolve()
                .then(fn)
                .catch(() => undefined),
        ),
    )
    await Promise.all([...running].map(stopProcess))
    if (registry) {
        // Only this run's entries are removed; another capture's never are.
        const own = new Set(recorded.map((entry) => entry.pgid))
        recorded.length = 0
        await updateRegistry(registry, (entries) => entries.filter((entry) => !own.has(entry.pgid)))
    }
    const finals = [...afterStop]
    afterStop.clear()
    for (const fn of finals)
        await Promise.resolve()
            .then(fn)
            .catch(() => undefined)
}

/**
 * Stops the process groups a registry lists that are still the groups this tool started. A group is identified by its
 * leader's pid and start time: while a process with the recorded pid runs, the group is stopped only if that process
 * started at the recorded time, since otherwise the pid has been reused. When the leader is gone but the group still
 * has members, it is the recorded group, because a pid is not reused as a process group id while that group exists.
 * Entries without a start time are dropped without stopping anything.
 */
export async function stopRecorded(file, log = () => undefined) {
    const entries = await readEntries(file)
    for (const entry of entries) {
        if (!isRecordedGroup(entry)) continue
        const { pgid } = entry
        log(`Stopping process group ${pgid}, left by an earlier capture`)
        signalGroup(pgid, 'SIGTERM')
        const deadline = Date.now() + 5_000
        while (groupAlive(pgid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100))
        if (groupAlive(pgid)) signalGroup(pgid, 'SIGKILL')
    }
    const handled = new Set(entries.map((entry) => entry.pgid))
    await updateRegistry(file, (current) => current.filter((entry) => !handled.has(entry.pgid)))
}

/** Whether a registry entry still names a live process group this tool started. */
export function isRecordedGroup({ pgid, start }, startOf = startTime) {
    if (!Number.isInteger(pgid) || typeof start !== 'string' || !start) return false
    const leaderStart = startOf(pgid)
    if (leaderStart) return leaderStart === start
    return groupAlive(pgid)
}

/** The start time `ps` reports for a process, or an empty string when no such process runs. */
export function startTime(pid) {
    try {
        // A fixed locale and timezone keep the text the same whichever environment records or later compares it.
        return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
            encoding: 'utf8',
            env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
        }).trim()
    } catch {
        return ''
    }
}

/**
 * Lists a process group this run started in the registry, with its leader's start time, so a later capture or `clean`
 * stops it if this run is killed before it can.
 */
export async function record(pgid) {
    if (!registry) return
    const entry = { pgid, start: startTime(pgid) }
    recorded.push(entry)
    await updateRegistry(registry, (entries) => [...entries, entry])
}

/** Removes a group from the registry once it has ended. */
export async function unrecord(pgid) {
    const index = recorded.findIndex((entry) => entry.pgid === pgid)
    if (index >= 0) recorded.splice(index, 1)
    if (registry) await updateRegistry(registry, (entries) => entries.filter((entry) => entry.pgid !== pgid))
}

/** Applies `change` to the registry's entries, one change at a time, writing a temporary file and renaming it. */
export function updateRegistry(file, change) {
    const next = registryWrites.then(async () => {
        const entries = change(await readEntries(file))
        const temporary = `${file}.${process.pid}.tmp`
        await writeFile(temporary, JSON.stringify(entries))
        await rename(temporary, file)
    })
    registryWrites = next.catch(() => undefined)
    return next.catch(() => undefined)
}

async function readEntries(file) {
    try {
        const entries = JSON.parse(await readFile(file, 'utf8'))
        return Array.isArray(entries) ? entries : []
    } catch {
        return []
    }
}

async function stopProcess(child) {
    if (child.exitCode !== null || child.signalCode !== null) {
        // The leader is gone, but the server it started may still run in its group.
        signalGroup(child.pid, 'SIGTERM')
        return
    }
    const exited = new Promise((resolveExit) => child.once('exit', resolveExit))
    signalChild(child, 'SIGTERM')
    const timer = setTimeout(() => signalChild(child, 'SIGKILL'), 5_000)
    await exited
    clearTimeout(timer)
}

// A child that leads its own process group is stopped with its group; any other child on its own.
function signalChild(child, signal) {
    if (!signalGroup(child.pid, signal)) child.kill(signal)
}

function signalGroup(pgid, signal) {
    try {
        process.kill(-pgid, signal)
        return true
    } catch {
        // The group is already gone, or the process leads none.
        return false
    }
}

function groupAlive(pgid) {
    try {
        process.kill(-pgid, 0)
        return true
    } catch {
        return false
    }
}
