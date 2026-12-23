import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import type { PublicationWorkloadClock } from './validate-publication-workload-clock.ts';

/** What a role runs and names for its point's clock; nothing on the agents' own. */
export interface PublicationWorkloadClockCommands {
    /** Before the role signs in: an agent with no offset ends its run before it joins the room. */
    readonly measure: readonly RallarBlackBoxTestCommand[];
    /**
     * After the role's window: its clock may have drifted or stepped since `measure`. It is for the record alone, so it
     * runs as the one child of a loop that continues past a failure, and no command takes its offset.
     */
    readonly measureAgain: readonly RallarBlackBoxTestCommand[];
    /** On the publish loop, which stamps each frame, and on the count, which reads the frames' ages. */
    readonly reference: Readonly<{ clockFrom?: string; }>;
    /** What `measure` may take, which the first barrier the cohort meets at waits through; 0 with none. */
    readonly measureTimeoutMs: number;
}

/** Eight attempts of at most 1 s each and the pauses between them, 8.7 s, with room for a page that is slow to start. */
const CLOCK_MEASURE_TIMEOUT_MS = 15_000;

export function createPublicationWorkloadClockCommands(
    clock: PublicationWorkloadClock,
    commandPrefix: string
): PublicationWorkloadClockCommands {
    const commandId = `${commandPrefix}-clock`;
    if (clock.kind === 'own') {
        return { measure: [], measureAgain: [], reference: {}, measureTimeoutMs: 0 };
    }
    const toMeasure = (measureCommandId: string): RallarBlackBoxTestCommand => ({
        kind: 'clock.offset',
        commandId: measureCommandId,
        timeoutMs: CLOCK_MEASURE_TIMEOUT_MS
    });
    return {
        measure: [toMeasure(commandId)],
        measureAgain: [{
            kind: 'loop',
            commandId: `${commandId}-after`,
            count: 1,
            continueOnFailure: true,
            commands: [toMeasure(`${commandId}-again`)]
        }],
        reference: { clockFrom: commandId },
        measureTimeoutMs: CLOCK_MEASURE_TIMEOUT_MS
    };
}
