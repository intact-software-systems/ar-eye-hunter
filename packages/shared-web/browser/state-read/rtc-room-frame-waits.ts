import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    AL_MESSAGE_RESOURCE_LIMITS,
    computeALMessageEnvelopeBytes
} from '@shared/al-contracts/al-message-resource-limits.ts';
import { resolveALMessageEffectiveExpireAtMs } from '@shared/al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { scheduleAtDeadline } from '@shared/resilience/timing/schedule-at-deadline.ts';
import { waitForNextTask } from '@shared/resilience/timing/wait-for-next-task.ts';

/** What one neighbour's waiting frames may hold; a room's may hold twice that and the page's four times. */
const MAX_PEER_FRAMES = 64;
const MAX_PEER_BYTES = 1024 * 1024;

interface HeldFrame {
    readonly message: ALMessage;
    readonly overlayId: string;
    readonly fromPeerId: string;
    /** Whether a read of the room can bring what the frame lacks. */
    readonly awaitsRead: boolean;
}

interface WaitingFrame extends HeldFrame {
    readonly byteLength: number;
    readonly place: number;
    /** Ends the wait: true admits the frame again, false gives it up. */
    readonly settle: (isAdmittedAgain: boolean) => void;
}

/** The room frames refused for want of room authority, each kept until that authority changes or the frame expires. */
export class RtcRoomFrameWaits {
    readonly #waiting = new Set<WaitingFrame>();
    /** The frames whose room is there, in the order they are to be judged; no bound counts them. */
    #inTurn = new Set<WaitingFrame>();
    #isJudging = false;
    /** The order the frames came in, which a frame keeps when it is refused again. */
    readonly #places = new WeakMap<ALMessage, number>();
    #lastPlace = 0;
    readonly #timers: Timers;

    constructor(timers: Timers) {
        this.#timers = timers;
    }

    /** The frame's wait; `undefined` when it states no expiry or a bound is reached, and those already waiting stay. */
    hold(held: HeldFrame): Promise<boolean> | undefined {
        const byteLength = computeALMessageEnvelopeBytes(held.message).right ??
            AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;
        return this.#isWithinBounds(held, byteLength) ? this.#keep(held, byteLength, this.#waiting) : undefined;
    }

    /**
     * The turn of a frame that arrives while frames of its room are being judged, behind them; `undefined` when there are
     * none, and when the frame states no expiry. No bound applies: a frame let past the others would end the earlier
     * ones of its stream.
     */
    joinTurn(arriving: HeldFrame): Promise<boolean> | undefined {
        for (const { overlayId } of this.#inTurn) {
            if (overlayId === arriving.overlayId) {
                return this.#keep(arriving, 0, this.#inTurn);
            }
        }
        return undefined;
    }

    /** The waiting frames `selects` names, in the order they began to wait. */
    select(selects: (frame: WaitingFrame) => boolean): readonly WaitingFrame[] {
        return [...this.#waiting].filter(selects);
    }

    /** Has every waiting frame `selects` names judged again, in the order they came. */
    judgeAgain(selects: (frame: WaitingFrame) => boolean): void {
        const selected = this.select(selects);
        selected.forEach((frame) => this.#waiting.delete(frame));
        this.#inTurn = new Set([...this.#inTurn, ...selected].sort((left, right) => left.place - right.place));
        void this.#judgeInTurn();
    }

    /** Gives up every waiting frame `selects` names; one whose room is there keeps its turn. */
    giveUp(selects: (frame: WaitingFrame) => boolean): void {
        this.select(selects).forEach((frame) => frame.settle(false));
    }

    dispose(): void {
        [...this.#waiting, ...this.#inTurn].forEach((frame) => frame.settle(false));
    }

    /** Lets one frame in per task: judging them all in one would keep the page from drawing until the last. */
    async #judgeInTurn(): Promise<void> {
        if (this.#isJudging) {
            return;
        }
        this.#isJudging = true;
        try {
            for (let [first] = this.#inTurn; first; [first] = this.#inTurn) {
                first.settle(true);
                await waitForNextTask();
            }
        }
        finally {
            this.#isJudging = false;
        }
    }

    #keep(held: HeldFrame, byteLength: number, kept: Set<WaitingFrame>): Promise<boolean> | undefined {
        const expireAtEpochMs = resolveALMessageEffectiveExpireAtMs(held.message);
        if (expireAtEpochMs === undefined) {
            return undefined;
        }
        const { promise: settled, resolve } = Promise.withResolvers<boolean>();
        const place = this.#places.get(held.message) ?? ++this.#lastPlace;
        this.#places.set(held.message, place);
        const frame: WaitingFrame = {
            ...held,
            byteLength,
            place,
            settle: (isAdmittedAgain) => {
                cancelExpiry();
                this.#waiting.delete(frame);
                this.#inTurn.delete(frame);
                resolve(isAdmittedAgain);
            }
        };
        kept.add(frame);
        // A frame that was never judged is judged at its expiry, which states it expired.
        const isJudgedAtExpiry = kept === this.#inTurn;
        const cancelExpiry = scheduleAtDeadline(this.#timers, expireAtEpochMs, () => frame.settle(isJudgedAtExpiry));
        return settled;
    }

    #isWithinBounds(arriving: HeldFrame, byteLength: number): boolean {
        const fits = (share: number, counts: (frame: WaitingFrame) => boolean): boolean => {
            const counted = this.select(counts);
            return counted.length < MAX_PEER_FRAMES * share &&
                counted.reduce((sum, frame) => sum + frame.byteLength, byteLength) <= MAX_PEER_BYTES * share;
        };
        return fits(1, (frame) => frame.fromPeerId === arriving.fromPeerId) &&
            fits(2, (frame) => frame.overlayId === arriving.overlayId) &&
            fits(4, () => true);
    }
}
