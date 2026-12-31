import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

/** In the environment of a run, which every process it starts takes over: so none of them is lost with its parent. */
const MARK_NAME = 'JOINT_TRIAL_RUN';
const LISTENING = '0A';
const NO_GROUP = -1;
const LOOK_EVERY_MS = 50;
/** Long enough for the kernel to take away what was killed. */
const KILLED_WITHIN_MS = 5_000;

export interface MarkedRunInput {
    /** Of this process's own Node. */
    readonly command: readonly string[];
    readonly directory: string;
    readonly mark: string;
}

/** In a session of its own, so a signal to the driver's group does not reach it: the driver ends what it started. */
export function spawnMarkedRun({ command, directory, mark }: MarkedRunInput): ChildProcess {
    return spawn(process.execPath, command, {
        cwd: directory,
        env: { ...process.env, [MARK_NAME]: mark },
        detached: true,
        stdio: ['ignore', 'inherit', 'pipe']
    });
}

export function readMarkedProcessIds(mark: string): readonly number[] {
    return readProcessIds().filter((processId) =>
        readProcessFile(processId, 'environ').split('\0').includes(`${MARK_NAME}=${mark}`)
    );
}

/**
 * Asks what the run started to end, and kills what is still there after `graceMs`. A browser's inner processes write over
 * their environment, so whoever shares a group with a marked process belongs to the run as well.
 */
export async function endMarkedProcesses(mark: string, graceMs: number): Promise<void> {
    const groups = new Set<number>();
    const readRest = () => {
        const marked = new Set(readMarkedProcessIds(mark));
        marked.forEach((processId) => groups.add(readGroup(processId)));
        groups.delete(NO_GROUP);
        return readProcessIds().filter((processId) => marked.has(processId) || groups.has(readGroup(processId)));
    };
    for (const [signal, waitMs] of [['SIGTERM', graceMs], ['SIGKILL', KILLED_WITHIN_MS]] as const) {
        readRest().forEach((processId) => sendSignal(processId, signal));
        for (const endAtMs = Date.now() + waitMs; readRest().length > 0 && Date.now() < endAtMs;) {
            await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
        }
    }
}

/** The ports of `ports` on which some process of the machine listens, over IPv4 or IPv6. */
export function readBusyPorts(ports: readonly number[]): readonly number[] {
    const listening = new Set(
        ['/proc/net/tcp', '/proc/net/tcp6'].filter((path) => existsSync(path)).flatMap((path) =>
            readFileSync(path, 'utf8').trim().split('\n').slice(1)
        )
            .map((line) => line.trim().split(/\s+/))
            .filter(([, , , state]) => state === LISTENING)
            .map(([, localAddress]) => parseInt(localAddress!.split(':')[1]!, 16))
    );
    return ports.filter((port) => listening.has(port));
}

function readProcessIds(): readonly number[] {
    return readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map(Number);
}

/** `NO_GROUP` for a process that has gone, and for one that has ended and only waits to be taken away. */
function readGroup(processId: number): number {
    const stat = readProcessFile(processId, 'stat');
    // The name, in brackets, may hold blanks.
    const [state, , group] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return group === undefined || state === 'Z' ? NO_GROUP : Number(group);
}

/** Empty for a process that has gone meanwhile. */
function readProcessFile(processId: number, name: 'environ' | 'stat'): string {
    try {
        return readFileSync(`/proc/${processId}/${name}`, 'utf8');
    }
    catch {
        return '';
    }
}

function sendSignal(processId: number, signal: NodeJS.Signals): void {
    try {
        process.kill(processId, signal);
    }
    catch {
        // It has ended by itself.
    }
}
