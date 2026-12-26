/** One timing row the server wrote to its log. */
export interface EdgeTrialServerTimingRow {
    readonly component: string;
    readonly operation: string;
    readonly atEpochMs: number;
    readonly details: Readonly<Record<string, string | number | boolean | null>>;
}

export interface EdgeTrialServerSecond {
    /** The longest wait before a batch that held a signalling message was taken up. */
    readonly signalWaitMs: number;
    readonly signalDispatches: number;
    /** Everything else the same worker handed on: room messages, their ACKs. */
    readonly otherDispatches: number;
    /** Of one processor; more than one thread can pass 1. */
    readonly cpuShare: number;
}

/**
 * What the server's worker did in each second it was sampled, with the processor time of that second beside it: a wait
 * with processor time to spare comes from the order of the work, and one without may come from the processor alone.
 */
export function computeEdgeTrialServerSeconds(
    rows: readonly EdgeTrialServerTimingRow[],
    samples: readonly { readonly atMs: number; readonly cpuMs: number; }[]
): readonly EdgeTrialServerSecond[] {
    const drains = rows.filter(({ component }) => component === 'ws-volatile-worker');
    return samples.slice(1).map((sample, index) => {
        const from = samples[index]!;
        const inSecond = drains.filter(({ atEpochMs }) => atEpochMs > from.atMs && atEpochMs <= sample.atMs);
        const sum = (field: string) => inSecond.reduce((total, { details }) => total + Number(details[field]), 0);
        const signalWaits = inSecond.filter(({ details }) => Number(details.signalDispatches) > 0)
            .map(({ details }) => Number(details.queueWaitMs));
        return {
            signalWaitMs: Math.max(0, ...signalWaits),
            signalDispatches: sum('signalDispatches'),
            otherDispatches: sum('otherDispatches'),
            cpuShare: (sample.cpuMs - from.cpuMs) / (sample.atMs - from.atMs)
        };
    });
}

/** The timing rows among the lines of a server log, which holds other lines too. */
export function toEdgeTrialServerTimingRows(log: string): readonly EdgeTrialServerTimingRow[] {
    return log.split('\n').filter((line) => line.startsWith('{') && line.includes('"rallar.timing"'))
        .map((line) => JSON.parse(line));
}
