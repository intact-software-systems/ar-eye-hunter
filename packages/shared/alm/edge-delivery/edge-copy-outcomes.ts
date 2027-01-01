import { LatestRepository } from '../../cache/LatestRepository.ts';
import { SynchronousNotifications } from '../../cache/synchronous-notifications.ts';
import type { ALDeliverySettlement, ALDeliverySettlementSink } from '../delivery/al-delivery-lifecycle.ts';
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

/**
 * What the carrier says of the frames of edge delivery, in the words of the messages they carry. The handle of a message
 * follows its own id, and the carrier knows only the id of each frame. A settlement of any other message passes through.
 */
export class EdgeCopyOutcomes {
    /** The carrier gave a copy up that it had admitted. */
    readonly refusals: SynchronousNotifications<EdgeCopyOutcomes.FollowedCopy>;
    /** A confirmation carries no message, so nobody is told of it; only a page that goes waits for it to leave. */
    readonly confirmations = new EdgeConfirmationsUnderway();
    private readonly settlements: ALDeliverySettlementSink;
    /** By frame id. */
    private readonly frames = new LatestRepository<string, EdgeCopyOutcomes.FollowedCopy | 'confirmation'>({
        maxEntries: MAX_FOLLOWED_FRAMES
    });

    constructor(settlements: ALDeliverySettlementSink) {
        this.settlements = settlements;
        this.refusals = new SynchronousNotifications((error) => {
            console.error('Error taking the refusal of an edge delivery copy', error);
        });
    }

    followCopy(frameId: string, copy: EdgeCopyOutcomes.FollowedCopy): void {
        this.frames.set(frameId, copy);
    }

    followConfirmation(frameId: string): void {
        this.frames.set(frameId, 'confirmation');
        this.confirmations.start(frameId);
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
            this.settlements({ ...settlement, msgId: frame.msgId });
        }
        if (isGivenUp(settlement)) {
            this.refusals.publishLatest(frame);
        }
    }
}

function isGivenUp(settlement: ALDeliverySettlement): boolean {
    return settlement.kind === 'attempts-exhausted' ||
        (settlement.kind === 'attempt-settled' && settlement.outcome !== 'sent' && !settlement.willRetry);
}
