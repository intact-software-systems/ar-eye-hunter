/**
 * The cell whose start the lane times. It runs before the relayed gap cells, whose failures follow a slow runner
 * (D1192), so no failure of theirs can be what made it late.
 */
const TIMED_SCENARIO_KEY = 'receipted-relay-path';

export interface AlmLaneTimeToCell {
    /** The carrier, scope and family, as the plan line names them. */
    readonly lane: string;
    readonly scenarioKey: string;
    readonly startedAtEpochMs: number;
    readonly nowEpochMs: number;
}

/** What the machine says of its processors, which are all of one model. */
export function toAlmLaneProcessor(
    processors: readonly { readonly model: string; }[]
): Readonly<{ model: string; count: number; }> {
    return { model: processors[0]?.model.trim() || 'not named', count: processors.length };
}

/** Printed only: no verdict of the lane reads it. */
export function announceAlmLaneProcessor(lane: string, processors: readonly { readonly model: string; }[]): void {
    const { model, count } = toAlmLaneProcessor(processors);
    console.info(`ALM lane runner ${lane}: processor="${model}" count=${count}`);
}

/** Printed only, once per family that plans the timed cell: no verdict of the lane reads it. */
export function announceAlmLaneTimeToCell(
    { lane, scenarioKey, startedAtEpochMs, nowEpochMs }: AlmLaneTimeToCell
): void {
    if (scenarioKey === TIMED_SCENARIO_KEY) {
        const seconds = ((nowEpochMs - startedAtEpochMs) / 1_000).toFixed(1);
        console.info(`ALM lane runner ${lane}: ${scenarioKey} reached after ${seconds} s`);
    }
}
