/** What GitHub says about one job of a workflow run. */
export interface WorkflowJobState {
    readonly name: string;
    readonly status: string;
    /** For a job that waits for a runner, the time it was queued. */
    readonly started_at: string;
}

const MACHINE_JOB = / on machine \d+$/u;

/** For a machine to be set up, to start its servers and to gather its room. */
const PREPARATION_MS = 12 * 60_000;

export type SharedStart =
    | Readonly<{ kind: 'start'; startAtEpochMs: number; }>
    | Readonly<{ kind: 'wait' | 'too-late'; }>;

/**
 * Whether and when the machines play together. Every machine reads the same times from GitHub, so all of them get the
 * same answer, whenever they ask: also a last machine that came so late that the first may have given up.
 */
export function computeSharedStart(
    jobs: readonly WorkflowJobState[],
    machineCount: number,
    longestWaitMs: number
): SharedStart {
    const started = jobs.filter(({ name, status }) =>
        MACHINE_JOB.test(name) && (status === 'in_progress' || status === 'completed')
    );
    if (started.length < machineCount) {
        return { kind: 'wait' };
    }
    const startedAtEpochMs = started.map(({ started_at }) => Date.parse(started_at));
    const last = Math.max(...startedAtEpochMs);
    return last - Math.min(...startedAtEpochMs) > longestWaitMs
        ? { kind: 'too-late' }
        : { kind: 'start', startAtEpochMs: last + PREPARATION_MS };
}
