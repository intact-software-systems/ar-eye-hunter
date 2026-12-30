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
/** What one task judges at most: more would keep a slow page from drawing, fewer would not catch up with what arrives. */
const MAX_FRAMES_PER_TASK = 8;

interface HeldFrame {
    readonly message: ALMessage;
    readonly overlayId: string;
    readonly fromPeerId: string;
    /** Whether a read of the room can bring what the frame lacks. */
    readonly awaitsRead: boolean;
    /** Whether the app has the frame already, which waits only for the neighbours a coming layout adds. */
    readonly isShown: boolean;
}

interface WaitingFrame extends HeldFrame {
    readonly byteLength: number;
    readonly place: number;
    /** Whether the frame was judged before it was kept; the others joined the turns at their arrival. */
    readonly wasJudged: boolean;
    /** Ends the wait: true admits the frame again, false gives it up. */
    readonly settle: (isAdmittedAgain: boolean) => void;
}

interface WaitBound {
    readonly share: number;
    readonly counts: (frame: WaitingFrame) => boolean;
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

    /**
     * The frame's wait; `undefined` when it states no expiry, repeats a copy that is kept or a bound is reached. The
     * places are shared fairly between neighbours: the one that uses the most of what ran out makes room, first with
     * its oldest shown frame, which the app has and the neighbours a layout adds need least, then with its newest.
     */
    hold(held: HeldFrame): Promise<boolean> | undefined {
        if (this.#isRepeat(held, this.#takePlace(held.message))) {
            return undefined;
        }
        const byteLength = computeALMessageEnvelopeBytes(held.message).right ??
            AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;
        return this.#makeRoom(held, byteLength) ? this.#keep(held, byteLength, this.#waiting) : undefined;
    }

    /**
     * The turn of a frame that arrives while frames of its room are being judged, behind them; `undefined` when there are
     * none, and when the frame states no expiry. No bound applies: a frame let past the others would end the earlier
     * ones of its stream. One that repeats a copy that is kept is given up.
     */
    joinTurn(arriving: HeldFrame): Promise<boolean> | undefined {
        if (![...this.#inTurn].some(({ overlayId }) => overlayId === arriving.overlayId)) {
            return undefined;
        }
        return this.#isRepeat(arriving, this.#takePlace(arriving.message))
            ? Promise.resolve(false)
            : this.#keep(arriving, 0, this.#inTurn);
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

    async #judgeInTurn(): Promise<void> {
        if (this.#isJudging) {
            return;
        }
        this.#isJudging = true;
        try {
            while (this.#inTurn.size > 0) {
                this.#selectNext().forEach((frame) => frame.settle(true));
                await waitForNextTask();
            }
        }
        finally {
            this.#isJudging = false;
        }
    }

    /**
     * The first frames in turn. One that was judged resumes through `afterInboundAdmission`, later than one that awaits its
     * turn alone, so one task that judged both would let the newer one go first.
     */
    #selectNext(): readonly WaitingFrame[] {
        const next = [...this.#inTurn].slice(0, MAX_FRAMES_PER_TASK);
        const otherKind = next.findIndex((frame) => frame.wasJudged !== next[0]?.wasJudged);
        return otherKind === -1 ? next : next.slice(0, otherKind);
    }

    /**
     * Whether an earlier copy of the message is kept from the same neighbour, which answers for both. A neighbour repeats
     * what stays unanswered, so its repeats would lengthen the wait that causes them.
     */
    #isRepeat({ message, fromPeerId }: HeldFrame, place: number): boolean {
        return [...this.#waiting, ...this.#inTurn].some((kept) =>
            kept.message.id.msgId === message.id.msgId && kept.message.id.senderId === message.id.senderId &&
            kept.fromPeerId === fromPeerId && kept.place < place
        );
    }

    /** The message's place in the order, given at its first call. */
    #takePlace(message: ALMessage): number {
        const place = this.#places.get(message) ?? ++this.#lastPlace;
        this.#places.set(message, place);
        return place;
    }

    #keep(held: HeldFrame, byteLength: number, kept: Set<WaitingFrame>): Promise<boolean> | undefined {
        const expireAtEpochMs = resolveALMessageEffectiveExpireAtMs(held.message);
        if (expireAtEpochMs === undefined) {
            return undefined;
        }
        const { promise: settled, resolve } = Promise.withResolvers<boolean>();
        const frame: WaitingFrame = {
            ...held,
            byteLength,
            place: this.#takePlace(held.message),
            wasJudged: kept !== this.#inTurn,
            settle: (isAdmittedAgain) => {
                cancelExpiry();
                this.#waiting.delete(frame);
                this.#inTurn.delete(frame);
                resolve(isAdmittedAgain);
            }
        };
        kept.add(frame);
        // A frame that was never judged is judged at its expiry, which states it expired.
        const cancelExpiry = scheduleAtDeadline(this.#timers, expireAtEpochMs, () => frame.settle(!frame.wasJudged));
        return settled;
    }

    /** Whether the frame fits, once the frames that give way to it have ended their wait. */
    #makeRoom(arriving: HeldFrame, byteLength: number): boolean {
        const bounds: readonly WaitBound[] = [
            { share: 1, counts: (frame) => frame.fromPeerId === arriving.fromPeerId },
            { share: 2, counts: (frame) => frame.overlayId === arriving.overlayId },
            { share: 4, counts: () => true }
        ];
        const leaving = new Set<WaitingFrame>();
        const fits = bounds.every((bound) => {
            const readStaying = (): readonly WaitingFrame[] =>
                this.select((frame) => bound.counts(frame) && !leaving.has(frame));
            let staying = readStaying();
            let toUse = resolveUsedUp(bound.share, staying, byteLength);
            while (toUse !== undefined) {
                const givesWay = selectOfLargestNeighbour(staying, { ...arriving, byteLength }, toUse);
                if (givesWay === undefined) {
                    return false;
                }
                leaving.add(givesWay);
                staying = readStaying();
                toUse = resolveUsedUp(bound.share, staying, byteLength);
            }
            return true;
        });
        if (fits) {
            leaving.forEach((frame) => frame.settle(false));
        }
        return fits;
    }
}

type SizedFrame = Pick<WaitingFrame, 'fromPeerId' | 'byteLength'>;

/** What a frame takes of the places or of the bytes. */
type ToUse = (frame: SizedFrame) => number;

/** The use of what the arriving frame no longer finds, places or bytes; `undefined` when it fits. */
function resolveUsedUp(share: number, staying: readonly WaitingFrame[], arrivingBytes: number): ToUse | undefined {
    if (staying.length >= MAX_PEER_FRAMES * share) {
        return () => 1;
    }
    const bytes = staying.reduce((sum, frame) => sum + frame.byteLength, arrivingBytes);
    return bytes > MAX_PEER_BYTES * share ? ({ byteLength }) => byteLength : undefined;
}

/** Which frame of the neighbour that uses the most gives way; the arriving frame's own gives only shown ones. */
function selectOfLargestNeighbour(
    staying: readonly WaitingFrame[],
    arriving: SizedFrame,
    toUse: ToUse
): WaitingFrame | undefined {
    const used = new Map<string, number>();
    for (const frame of [arriving, ...staying]) {
        used.set(frame.fromPeerId, (used.get(frame.fromPeerId) ?? 0) + toUse(frame));
    }
    const [largestPeerId] = [...used].reduce((largest, next) => next[1] > largest[1] ? next : largest);
    const ofLargest = staying.filter(({ fromPeerId }) => fromPeerId === largestPeerId)
        .sort((left, right) => left.place - right.place);
    return ofLargest.find(({ isShown }) => isShown) ??
        (largestPeerId === arriving.fromPeerId ? undefined : ofLargest.at(-1));
}
