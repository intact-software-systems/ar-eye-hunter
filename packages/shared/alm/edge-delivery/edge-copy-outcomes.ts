import { LatestRepository } from '../../cache/LatestRepository.ts';
import { SynchronousNotifications } from '../../cache/synchronous-notifications.ts';
import type { ALDeliverySettlement, ALDeliverySettlementSink } from '../delivery/al-delivery-lifecycle.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '../outbound/al-outbound-message-runtime.ts';
import { toALOutboundResendEffectId } from '../outbound/attempt-identity/al-outbound-attempt-identity.ts';
import { EdgeConfirmationsUnderway } from './edge-confirmations-underway.ts';

/** Far more than the frames of one page that wait in its carrier at once. */
const MAX_FOLLOWED_FRAMES = 8_192;

export namespace EdgeCopyOutcomes {
    /** The message a frame carries, and which of its copies the frame is. */
    export interface FollowedCopy {
        readonly msgId: string;
        readonly number: number;
    }
}

interface FollowedFrame extends EdgeCopyOutcomes.FollowedCopy {
    /** Whether an earlier copy had left the page when this one's first attempt started; undefined before that. */
    readonly isResend: boolean | undefined;
}

type AttemptSettlement = Extract<ALDeliverySettlement, { kind: 'attempt-started' | 'attempt-settled'; }>;

/**
 * What the carrier says of the frames of edge delivery, in the words of the messages they carry. The handle of a message
 * follows its own id, and the carrier knows only the id of each frame. A settlement of any other message passes through.
 */
export class EdgeCopyOutcomes {
    /** The carrier gave a copy up that it had admitted. */
    readonly refusals: SynchronousNotifications<EdgeCopyOutcomes.FollowedCopy>;
    /** The id of a message each time a copy of it left the page for a neighbour. */
    readonly departures: SynchronousNotifications<string>;
    /** A confirmation carries no message, so nobody is told of it; only a page that goes waits for it to leave. */
    readonly confirmations = new EdgeConfirmationsUnderway();
    private readonly settlements: ALDeliverySettlementSink;
    /** By frame id. */
    private readonly frames = new LatestRepository<string, FollowedFrame | 'confirmation'>({
        maxEntries: MAX_FOLLOWED_FRAMES
    });
    /** The messages of which a copy left the page. */
    private readonly sentMsgIds = new LatestRepository<string, true>({ maxEntries: MAX_FOLLOWED_FRAMES });

    constructor(settlements: ALDeliverySettlementSink) {
        this.settlements = settlements;
        this.refusals = new SynchronousNotifications((error) => {
            console.error('Error taking the refusal of an edge delivery copy', error);
        });
        this.departures = new SynchronousNotifications((error) => {
            console.error('Error taking the departure of an edge delivery copy', error);
        });
    }

    followCopy(frameId: string, copy: EdgeCopyOutcomes.FollowedCopy): void {
        this.frames.set(frameId, { ...copy, isResend: undefined });
    }

    followConfirmation(frameId: string): void {
        this.frames.set(frameId, 'confirmation');
        this.confirmations.start(frameId);
    }

    /**
     * A carrier's word on a send, that it waits for its channel or was held to its deadline, names the message too: the
     * application knows no other id, and the page's figures pair it with the message's settlements.
     */
    toMessageDiagnostic(event: ALOutboundRuntimeDiagnosticsEvent): ALOutboundRuntimeDiagnosticsEvent {
        if (event.kind !== 'congestion' && event.kind !== 'held-send-expired') {
            return event;
        }
        const frame = this.frames.read(event.msgId);
        return frame === undefined || frame === 'confirmation' ? event : { ...event, msgId: frame.msgId };
    }

    accept(settlement: ALDeliverySettlement): void {
        const frame = this.frames.read(settlement.msgId);
        if (frame === undefined) {
            this.settlements(settlement);
            return;
        }
        if (frame === 'confirmation') {
            this.confirmations.acceptSettlement(settlement);
            return;
        }
        if (settlement.kind === 'attempt-started' || settlement.kind === 'attempt-settled') {
            this.settlements(this.toMessageAttempt(settlement, frame));
        }
        if (isGivenUp(settlement)) {
            this.refusals.publishLatest(frame);
        }
    }

    /** The carrier sees the first send of each copy. Of the message, each after the first that left is a resend. */
    private toMessageAttempt(attempt: AttemptSettlement, frame: FollowedFrame): AttemptSettlement {
        const { msgId, number } = frame;
        const isResend = frame.isResend ?? this.sentMsgIds.has(msgId);
        this.frames.set(attempt.msgId, { ...frame, isResend });
        if (attempt.kind === 'attempt-settled' && attempt.outcome === 'sent') {
            this.sentMsgIds.set(msgId, true);
            this.departures.publishLatest(msgId);
        }
        return {
            ...attempt,
            msgId,
            attemptId: isResend ? toALOutboundResendEffectId(attempt.attemptId, number - 1) : attempt.attemptId
        };
    }
}

function isGivenUp(settlement: ALDeliverySettlement): boolean {
    return settlement.kind === 'attempts-exhausted' ||
        (settlement.kind === 'attempt-settled' && settlement.outcome !== 'sent' && !settlement.willRetry);
}
