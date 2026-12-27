/** One timing row the server wrote to its log. */
export interface EdgeTrialServerTimingRow {
    readonly component: string;
    readonly operation: string;
    readonly atEpochMs: number;
    readonly durationMs: number;
    readonly details: Readonly<Record<string, string | number | boolean | null>>;
}

export interface EdgeTrialServerWork {
    /** How long each signalling message waited before the worker took it up. */
    readonly signalWaitsMs: readonly number[];
    /** The longest the server's one thread was held up, in each sample of about a second. */
    readonly threadHoldUpsMs: readonly number[];
    /** What the worker that hands on signalling handed on besides: room messages, their ACKs. */
    readonly otherDispatches: number;
    readonly workerBusyMs: number;
    /** Of one processor; more than one thread can pass 1. Undefined without two samples in the stretch. */
    readonly cpuShare: number | undefined;
}

export interface EdgeTrialServerWorkInput {
    readonly rows: readonly EdgeTrialServerTimingRow[];
    readonly cpuSamples: readonly { readonly atMs: number; readonly cpuMs: number; }[];
    readonly fromMs: number;
    readonly untilMs: number;
}

/**
 * What the server did in one stretch of a run. Signalling that waits far longer than the thread is held up waits in
 * the queue, behind other work; signalling that waits about as long as that waits for the processor.
 */
export function computeEdgeTrialServerWork(
    { rows, cpuSamples, fromMs, untilMs }: EdgeTrialServerWorkInput
): EdgeTrialServerWork {
    const inside = rows.filter(({ atEpochMs }) => atEpochMs >= fromMs && atEpochMs < untilMs);
    const of = (component: string, operation: string) =>
        inside.filter((row) => row.component === component && row.operation === operation);
    const drains = of('ws-volatile-worker', 'effect-drain');
    const samples = cpuSamples.filter(({ atMs }) => atMs >= fromMs && atMs < untilMs);
    const [first, last] = [samples[0], samples.at(-1)];
    return {
        signalWaitsMs: of('rtc-signaling-queue', 'dequeued').map(({ details }) => Number(details.queueAgeMs)),
        threadHoldUpsMs: of('runtime', 'event-loop-lag').map(({ details }) => Number(details.maxLagMs)),
        otherDispatches: drains.reduce((sum, { details }) => sum + Number(details.otherDispatches), 0),
        workerBusyMs: drains.reduce((sum, { durationMs }) => sum + durationMs, 0),
        cpuShare: first === undefined || last === undefined || last === first
            ? undefined
            : (last.cpuMs - first.cpuMs) / (last.atMs - first.atMs)
    };
}

/** The timing rows among the lines of a server log, which holds other lines too. */
export function toEdgeTrialServerTimingRows(log: string): readonly EdgeTrialServerTimingRow[] {
    return log.split('\n').filter((line) => line.startsWith('{') && line.includes('"rallar.timing"'))
        .map((line) => JSON.parse(line));
}
