import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import type { ALMessageDropReasonCode } from '../../../al-contracts/al-policy.ts';
import { toError } from '../../../resilience/to-error.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '../al-inbound-runtime-diagnostics.ts';

/**
 * Why a session tells its app it moved past sequences it will never deliver: it gave up a gap; a held message's lifetime
 * ended; the page held a message and lost it, its own retention of the copy ending before the message's lifetime; a
 * newer message of its key replaced it; the page refused it at its delivery; the page could not finish its delivery, so
 * the app may have received it; for a page with no record of the conversation, the conversation starts here, after
 * `throughSeq`; or the page found a record of the conversation it could not read and dropped it with the messages held
 * under it, so the conversation starts again after `throughSeq` and the app may lack any of the range, which runs from
 * after the last message the page delivered or released, or from 1.
 */
export type ALInboundOrderingSkipReason =
    | 'conversation-broken'
    | 'delivery-unfinished'
    | 'gave-up'
    | 'held-message-expired'
    | 'held-message-lost'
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

/** Why a copy its plan dropped at delivery is skipped: a newer copy of its key replaced it, its lifetime ended, or refused. */
export function toALInboundDroppedSkipReason(
    code: ALMessageDropReasonCode
): Extract<ALInboundOrderingSkipReason, `held-message-${string}`> {
    switch (code) {
        case 'superseded':
            return 'held-message-replaced';
        case 'expired':
            return 'held-message-expired';
        default:
            return 'held-message-refused';
    }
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
