import { waitForNextTask } from '../resilience/timing/wait-for-next-task.ts';

export namespace RtcNeighbourTurns {
    export interface Input {
        /** The most copies of all neighbours that hold a turn at one time. */
        readonly judgedAtOnce: number;
        /** The most copies of one neighbour that wait for their turn. */
        readonly waiting: number;
        /** The most bytes of one neighbour that wait for their turn. */
        readonly waitingBytes: number;
    }

    export interface Copy {
        readonly fromPeerId: string;
        /** The copy's origin. */
        readonly originPeerId: string;
        /** Whether one that is given up leaves a gap before those behind it. */
        readonly isOrdered: boolean;
        /** Read only when the copy has to wait. */
        readonly computeByteLength: () => number;
        /** Read only when the copy has to wait. Undefined for one whose message never comes in several copies. */
        readonly readRepeat: () => Repeat | undefined;
    }

    /** One of several copies of a message, each of which names whom it goes to. */
    export interface Repeat {
        /** The same for every copy of the message that takes the same ways. */
        readonly key: string;
        readonly recipients: readonly string[];
    }
}

/** `judgedAtOnce` balances how fast a slow page judges against how strictly the turns are kept. */
export const RTC_NEIGHBOUR_TURN_LIMITS: RtcNeighbourTurns.Input = {
    judgedAtOnce: 16,
    waiting: 1024,
    waitingBytes: 4 * 1024 * 1024
};

interface WaitingCopy {
    readonly repeat: RtcNeighbourTurns.Repeat | undefined;
    readonly isOrdered: boolean;
    readonly byteLength: number;
    /** True: the copy's turn begins. False: the copy is given up. */
    readonly settle: (hasTurn: boolean) => void;
}

interface WaitingOfOrigin {
    readonly copies: WaitingCopy[];
    bytes: number;
}

/** One neighbour's waiting copies by origin, in the order of the origins' next turn. */
type WaitingByOrigin = Map<string, WaitingOfOrigin>;

/**
 * Gives the copies of all neighbours their turns to be judged: one neighbour after the other, and of each neighbour one
 * origin after the other. The next turn begins in a task of its own, which lets
 * the copies that arrived meanwhile take their places first.
 */
export class RtcNeighbourTurns {
    readonly #input: RtcNeighbourTurns.Input;
    /** In the order of the neighbours' next turn. */
    readonly #waitingByPeerId = new Map<string, WaitingByOrigin>();
    #judged = 0;

    constructor(input: RtcNeighbourTurns.Input) {
        this.#input = input;
    }

    /**
     * False, and no turn, when an earlier copy of the message still waits behind the same neighbour and goes to everybody
     * that this one names: a page that is behind would else pass on each resend after that one.
     * Resolves true at the copy's turn, which lasts until `end`; at once when a turn is free. Resolves false when it is given up:
     * past its neighbour's bounds, it is the oldest unordered copy of the origin that has the most waiting there, else that origin's newest.
     */
    begin(copy: RtcNeighbourTurns.Copy): Promise<boolean> | boolean {
        if (this.#judged < this.#input.judgedAtOnce) {
            this.#judged += 1;
            return true;
        }
        const waiting: WaitingByOrigin = this.#waitingByPeerId.get(copy.fromPeerId) ?? new Map();
        const repeat = copy.readRepeat();
        if (repeat && waiting.get(copy.originPeerId)?.copies.some((earlier) => isServedBy(repeat, earlier.repeat))) {
            return false;
        }
        const byteLength = copy.computeByteLength();
        this.#waitingByPeerId.set(copy.fromPeerId, waiting);
        const ofOrigin = waiting.get(copy.originPeerId) ?? { copies: [], bytes: 0 };
        waiting.set(copy.originPeerId, ofOrigin);
        ofOrigin.bytes += byteLength;
        const turn = new Promise<boolean>((settle) =>
            ofOrigin.copies.push({ repeat, isOrdered: copy.isOrdered, byteLength, settle })
        );
        giveUpPastBounds(waiting, this.#input);
        return turn;
    }

    async end(): Promise<void> {
        await waitForNextTask();
        this.#beginNextTurn();
    }

    /** Gives up every copy that waits. */
    dispose(): void {
        for (const waiting of this.#waitingByPeerId.values()) {
            for (const { copies } of waiting.values()) {
                copies.forEach((copy) => copy.settle(false));
            }
        }
        this.#waitingByPeerId.clear();
    }

    #beginNextTurn(): void {
        const [next] = this.#waitingByPeerId;
        if (next === undefined) {
            this.#judged -= 1;
            return;
        }
        const [peerId, waiting] = next;
        this.#waitingByPeerId.delete(peerId);
        const copy = takeNextCopy(waiting);
        if (waiting.size > 0) {
            this.#waitingByPeerId.set(peerId, waiting);
        }
        copy.settle(true);
    }
}

function isServedBy(repeat: RtcNeighbourTurns.Repeat, earlier: RtcNeighbourTurns.Repeat | undefined): boolean {
    return repeat.key === earlier?.key && repeat.recipients.every((peerId) => earlier.recipients.includes(peerId));
}

function takeNextCopy(waiting: WaitingByOrigin): WaitingCopy {
    const [[originPeerId, ofOrigin]] = waiting;
    waiting.delete(originPeerId);
    const copy = takeCopyAt(ofOrigin, 0);
    if (ofOrigin.copies.length > 0) {
        waiting.set(originPeerId, ofOrigin);
    }
    return copy;
}

function takeCopyAt(ofOrigin: WaitingOfOrigin, index: number): WaitingCopy {
    const [copy] = ofOrigin.copies.splice(index, 1);
    ofOrigin.bytes -= copy!.byteLength;
    return copy!;
}

function giveUpPastBounds(waiting: WaitingByOrigin, input: RtcNeighbourTurns.Input): void {
    for (;;) {
        let count = 0;
        let bytes = 0;
        let fullestPeerId = '';
        let fullest: WaitingOfOrigin = { copies: [], bytes: 0 };
        for (const [originPeerId, ofOrigin] of waiting) {
            count += ofOrigin.copies.length;
            bytes += ofOrigin.bytes;
            if (toShareOfBounds(ofOrigin, input) > toShareOfBounds(fullest, input)) {
                fullestPeerId = originPeerId;
                fullest = ofOrigin;
            }
        }
        if (count <= input.waiting && bytes <= input.waitingBytes) {
            return;
        }
        // None unordered: index -1 takes the newest.
        takeCopyAt(fullest, fullest.copies.findIndex(({ isOrdered }) => !isOrdered)).settle(false);
        if (fullest.copies.length === 0) {
            waiting.delete(fullestPeerId);
        }
    }
}

/** How much of what one neighbour may have waiting is this origin's, by whichever bound is nearer. */
function toShareOfBounds({ copies, bytes }: WaitingOfOrigin, input: RtcNeighbourTurns.Input): number {
    return Math.max(copies.length / input.waiting, bytes / input.waitingBytes);
}
