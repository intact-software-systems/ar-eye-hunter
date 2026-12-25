import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    AL_MESSAGE_RESOURCE_LIMITS,
    computeALMessageEnvelopeBytes
} from '@shared/al-contracts/al-message-resource-limits.ts';
import { resolveALMessageEffectiveExpireAtMs } from '@shared/al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { scheduleAtDeadline } from '@shared/resilience/timing/schedule-at-deadline.ts';

/** What one neighbour's waiting frames may hold; a room's may hold twice that and the page's four times. */
const MAX_PEER_FRAMES = 64;
const MAX_PEER_BYTES = 1024 * 1024;

interface WaitingFrame {
    readonly message: ALMessage;
    readonly overlayId: string;
    readonly fromPeerId: string;
    readonly byteLength: number;
    /** Ends the wait: true admits the frame again, false gives it up. */
    readonly settle: (isAdmittedAgain: boolean) => void;
    readonly settled: Promise<boolean>;
}

/** The room frames refused for want of room authority, each kept until that authority changes or the frame expires. */
export class RtcRoomFrameWaits {
    readonly #waiting = new Set<WaitingFrame>();
    readonly #timers: Timers;

    constructor(timers: Timers) {
        this.#timers = timers;
    }

    /** The frame's wait; `undefined` when it states no expiry or a bound is reached, and those already waiting stay. */
    hold(overlayId: string, message: ALMessage, fromPeerId: string): WaitingFrame | undefined {
        const expireAtEpochMs = resolveALMessageEffectiveExpireAtMs(message);
        const byteLength = computeALMessageEnvelopeBytes(message).right ?? AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;
        const { promise: settled, resolve: settle } = Promise.withResolvers<boolean>();
        const frame: WaitingFrame = { message, overlayId, fromPeerId, byteLength, settle, settled };
        if (expireAtEpochMs === undefined || !this.#isWithinBounds(frame)) {
            return undefined;
        }
        this.#waiting.add(frame);
        const cancelExpiry = scheduleAtDeadline(this.#timers, expireAtEpochMs, () => settle(false));
        void settled.then(() => {
            cancelExpiry();
            this.#waiting.delete(frame);
        });
        return frame;
    }

    /** Ends the wait of every frame `selects` names, in the order they began to wait. */
    settleEach(selects: (frame: WaitingFrame) => boolean, isAdmittedAgain: boolean): void {
        for (const frame of this.#waiting) {
            if (selects(frame)) {
                frame.settle(isAdmittedAgain);
            }
        }
    }

    #isWithinBounds(arriving: WaitingFrame): boolean {
        const fits = (share: number, counts: (frame: WaitingFrame) => boolean): boolean => {
            const counted = [...this.#waiting].filter(counts);
            return counted.length < MAX_PEER_FRAMES * share &&
                counted.reduce((sum, frame) => sum + frame.byteLength, arriving.byteLength) <= MAX_PEER_BYTES * share;
        };
        return fits(1, (frame) => frame.fromPeerId === arriving.fromPeerId) &&
            fits(2, (frame) => frame.overlayId === arriving.overlayId) &&
            fits(4, () => true);
    }
}
