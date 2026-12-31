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

/**
 * The start of the shared window, or undefined while a machine waits for a runner. Every machine reads the same times
 * from GitHub, so all of them compute the same start, whenever they ask.
 */
export function computeSharedStart(jobs: readonly WorkflowJobState[], machineCount: number): number | undefined {
    const started = jobs.filter(({ name, status }) =>
        MACHINE_JOB.test(name) && (status === 'in_progress' || status === 'completed')
    );
    if (started.length < machineCount) {
        return undefined;
    }
    return Math.max(...started.map(({ started_at }) => Date.parse(started_at))) + PREPARATION_MS;
}
