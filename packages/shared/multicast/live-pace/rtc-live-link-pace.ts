import type { RtcLinkQuestions } from './rtc-link-questions.ts';

/** A link that took no copy for this long is forgotten; no slowest cadence is longer. */
const FORGET_LINK_MS = 60_000;

const NONE_HELD: ReadonlySet<string> = new Set();

export namespace RtcLiveLinkPace {
    /** What the live channel of a value states of its pace. */
    export interface Pace {
        readonly laneKey: string;
        readonly slowestCadenceMs: number;
    }

    export type Questions = Pick<RtcLinkQuestions, 'ask' | 'isBusy'>;
}

interface PacedValue {
    readonly pace: RtcLiveLinkPace.Pace;
    held: ReadonlySet<string> | undefined;
}

/**
 * Keeps each peer link of the page at a pace of its own for the live channels that accept a slower one: a link that is
 * still busy with what went before is left out of a value's copies until the slowest cadence has gone by. Peer connections
 * share a full upload unevenly, so neither a free link nor a full one tells of the others.
 */
export class RtcLiveLinkPace {
    readonly #questions: RtcLiveLinkPace.Questions;
    readonly #values = new Map<string, PacedValue>();
    readonly #lastCopyAtMs = new Map<string, number>();

    constructor(questions: RtcLiveLinkPace.Questions) {
        this.#questions = questions;
    }

    /** Asks every link, and answers whether each one is still busy with what went before. */
    isEveryLinkBusy(peerIds: readonly string[]): boolean {
        this.#questions.ask(peerIds);
        return peerIds.length > 0 && peerIds.every((peerId) => this.#questions.isBusy(peerId));
    }

    /** From here to `end` the value's copies are paced. */
    start(msgId: string, pace: RtcLiveLinkPace.Pace): void {
        this.#values.set(msgId, { pace, held: undefined });
    }

    end(msgId: string): void {
        this.#values.delete(msgId);
    }

    /** The links to leave out of the value's copies; the others are taken to get one now. Planned again, it answers the same. */
    takeHeldPeerIds(msgId: string, peerIds: readonly string[], nowMs: number): ReadonlySet<string> {
        const value = this.#values.get(msgId);
        if (value === undefined) {
            return NONE_HELD;
        }
        value.held ??= this.#computeHeld(value.pace, peerIds, nowMs);
        return value.held;
    }

    #computeHeld(
        { laneKey, slowestCadenceMs }: RtcLiveLinkPace.Pace,
        peerIds: readonly string[],
        nowMs: number
    ): ReadonlySet<string> {
        const busy = peerIds.filter((peerId) =>
            this.#questions.isBusy(peerId) &&
            nowMs - (this.#lastCopyAtMs.get(toLinkKey(laneKey, peerId)) ?? Number.NEGATIVE_INFINITY) < slowestCadenceMs
        );
        // With every link busy the stage waited as long as the application accepts, so the value goes to all.
        const held = busy.length === peerIds.length ? NONE_HELD : new Set(busy);
        this.#lastCopyAtMs.forEach((atMs, key) => nowMs - atMs > FORGET_LINK_MS && this.#lastCopyAtMs.delete(key));
        peerIds.filter((peerId) => !held.has(peerId)).forEach((peerId) =>
            this.#lastCopyAtMs.set(toLinkKey(laneKey, peerId), nowMs)
        );
        return held;
    }
}

function toLinkKey(laneKey: string, peerId: string): string {
    return JSON.stringify([laneKey, peerId]);
}
