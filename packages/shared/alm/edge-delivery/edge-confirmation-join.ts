import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { isALEdgeConfirmation } from '../../al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { createDefaultTimers, type Timers } from '../../resilience/timers.ts';
import { toError } from '../../resilience/to-error.ts';
import {
    AL_SUBMISSION_NOT_READY_RETRY_MS,
    type ALOutboundPreparedSendResult,
    type ALOutboundSettledSendResult
} from '../outbound/al-outbound-message-runtime.ts';
import {
    toEdgeConfirmationFrames,
    type EdgeConfirmationFrame
} from './edge-confirmation-bundle.ts';
import type { EdgeDeliveryPolicy } from './edge-delivery-policy.ts';

interface HeldConfirmation {
    readonly message: ALMessage;
    readonly settle: (result: ALOutboundSettledSendResult) => void;
}

interface HeldFrame {
    readonly write: EdgeConfirmationFrameWriter;
    readonly confirmations: HeldConfirmation[];
}

/** Writes one frame to the neighbour's channel, by the channel's own limit. */
export type EdgeConfirmationFrameWriter = (
    frame: EdgeConfirmationFrame['frame']
) => Promise<ALOutboundSettledSendResult>;

export namespace EdgeConfirmationJoin {
    export interface Dependencies {
        /**
         * Frames leave at the marks of this step on the clock. Pages share it about, so a way of several links waits less
         * than a whole step at each: over four links 82 ms in all when a link takes 2 ms, and 28 ms when it takes 20 ms.
         */
        readonly markMs: number;
        readonly timers: Timers;
    }
}

/** Absent for a page whose policy joins nothing, or that has none. */
export function createDefaultEdgeConfirmationJoin(
    policy: EdgeDeliveryPolicy | undefined,
    nowMs: () => number
): EdgeConfirmationJoin | undefined {
    const markMs = policy?.joinConfirmationsMs;
    return markMs === undefined
        ? undefined
        : new EdgeConfirmationJoin({ markMs, timers: { ...createDefaultTimers(), nowMs } });
}

/**
 * Holds the confirmations for one neighbour until the next mark and sends them in one frame, the page's own among them. It
 * decides nothing about a delivery: what is lost here is asked for again by a resend.
 */
export class EdgeConfirmationJoin {
    private readonly dependencies: EdgeConfirmationJoin.Dependencies;
    private readonly heldByPeerId = new Map<string, HeldFrame>();
    private holdsFromMs = 0;

    constructor(dependencies: EdgeConfirmationJoin.Dependencies) {
        this.dependencies = dependencies;
    }

    /**
     * Whether a frame waits for others. A page with one open link passes nothing on, so its own goes at once; with more
     * links its own waits for the next mark too.
     */
    isHeld(message: ALMessage, openLinkCount: number): boolean {
        return isALEdgeConfirmation(message) && openLinkCount > 1 &&
            this.dependencies.timers.nowMs() >= this.holdsFromMs;
    }

    /** Holds the confirmation and answers once its frame was written. */
    hold(peerId: string, message: ALMessage, write: EdgeConfirmationFrameWriter): ALOutboundPreparedSendResult {
        const { timers, markMs } = this.dependencies;
        const settled = new Promise<ALOutboundSettledSendResult>((settle) => {
            const held = this.heldByPeerId.get(peerId);
            if (held !== undefined) {
                held.confirmations.push({ message, settle });
                return;
            }
            this.heldByPeerId.set(peerId, { write, confirmations: [{ message, settle }] });
            const untilMarkMs = markMs - timers.nowMs() % markMs;
            timers.schedule(async () => await this.writeHeld(peerId), untilMarkMs);
        });
        return { status: 'queued', settled };
    }

    /**
     * Sends what it holds now and holds nothing before `holdsFromMs`, for a page that is about to go. Undefined when it
     * held nothing, else settles once each frame was handed to its channel or given up.
     */
    flush(holdsFromMs: number): Promise<void> | undefined {
        this.holdsFromMs = holdsFromMs;
        const written = [...this.heldByPeerId.keys()].map(async (peerId) => await this.writeHeld(peerId));
        return written.length === 0 ? undefined : Promise.all(written).then(() => undefined);
    }

    private async writeHeld(peerId: string): Promise<void> {
        const frame = this.heldByPeerId.get(peerId);
        if (frame === undefined) {
            return;
        }
        const { write, confirmations: held } = frame;
        this.heldByPeerId.delete(peerId);
        const settleByMessage = new Map(held.map(({ message, settle }) => [message, settle]));
        for (const { frame, confirmations } of toEdgeConfirmationFrames(held.map(({ message }) => message))) {
            const result = await write(frame).catch((error): ALOutboundSettledSendResult => ({
                status: 'not-ready',
                submissionAttempted: false,
                reason: toError(error).message,
                retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS
            }));
            confirmations.forEach((confirmation) => settleByMessage.get(confirmation)?.(result));
        }
    }
}
