import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import { toError } from '../../../resilience/to-error.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '../al-inbound-runtime-diagnostics.ts';

/**
 * Why a session tells its app it moved past sequences it will never deliver: it gave up a gap; a held message's lifetime
 * ended; a newer message of its key replaced it; the page refused it at its delivery; or, for a page with no record of
 * the conversation, the conversation starts here, after `throughSeq`.
 */
export type ALInboundOrderingSkipReason =
    | 'gave-up'
    | 'held-message-expired'
    | 'held-message-replaced'
    | 'held-message-refused'
    | 'started-here';

/** One range of a conversation a session skips, named as the app knows the conversation. */
export interface ALInboundOrderingSkip {
    readonly orderingKey: string;
    readonly senderId: string;
    readonly epoch: number;
    readonly fromSeq: number;
    readonly throughSeq: number;
    readonly reason: ALInboundOrderingSkipReason;
    /** The carrier of the copy or lane that caused it. */
    readonly carrier: ALDeliveryCarrier;
}

export interface TellALInboundOrderingSkipInput {
    /** Absent where the app hears no skip: the notice is dropped and counted. */
    readonly listener: ((skip: ALInboundOrderingSkip) => void) | undefined;
    readonly diagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
    readonly workerId: string;
}

/**
 * Tells the app one skip, in its place in the delivery chain. A listener that throws counts as told: its error is
 * reported and stops nothing. With no listener the skip is dropped and only reported.
 */
export function tellALInboundOrderingSkip(skip: ALInboundOrderingSkip, input: TellALInboundOrderingSkipInput): void {
    if (input.listener === undefined) {
        input.diagnostics?.({ kind: 'ordering-skip-dropped', workerId: input.workerId, skip });
        return;
    }
    try {
        input.listener(skip);
    }
    catch (error) {
        input.diagnostics?.({
            kind: 'ordering-skip-listener-failed',
            workerId: input.workerId,
            skip,
            error: toError(error).message
        });
    }
}
