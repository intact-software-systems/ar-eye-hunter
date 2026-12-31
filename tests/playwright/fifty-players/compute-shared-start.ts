/** What GitHub says about one job of a workflow run. */
export interface WorkflowJobState {
    readonly name: string;
    readonly status: string;
    /** For a job that waits for a runner, the time it was queued. */
    readonly started_at: string;
}

const MACHINE_JOB = / on machine \d+$/u;

/** For a machine to start its servers and to gather its room. */
const PREPARATION_MS = 12 * 60_000;

/** Machines that wait hold their runners, so nobody plays when the last one comes later than this after the first. */
const LONGEST_WAIT_MS = 60 * 60_000;

/** For GitHub to show a machine that came in the last moment. */
const LATE_NEWS_MS = 5 * 60_000;

export type SharedStart =
    | Readonly<{ kind: 'start'; startAtEpochMs: number; }>
    | Readonly<{ kind: 'wait' | 'too-late'; }>;

/**
 * Whether and when the machines play together. Every machine reads the same times from GitHub, so all of them get the
 * same start, or none, whenever they ask.
 */
export function computeSharedStart(
    jobs: readonly WorkflowJobState[],
    machineCount: number,
    nowEpochMs: number
): SharedStart {
    const startedAtEpochMs = jobs
        .filter(({ name, status }) => MACHINE_JOB.test(name) && (status === 'in_progress' || status === 'completed'))
        .map(({ started_at }) => Date.parse(started_at));
    const lastChance = Math.min(...startedAtEpochMs) + LONGEST_WAIT_MS;
    if (startedAtEpochMs.length < machineCount) {
        return { kind: nowEpochMs > lastChance + LATE_NEWS_MS ? 'too-late' : 'wait' };
    }
    const last = Math.max(...startedAtEpochMs);
    return last > lastChance ? { kind: 'too-late' } : { kind: 'start', startAtEpochMs: last + PREPARATION_MS };
}
