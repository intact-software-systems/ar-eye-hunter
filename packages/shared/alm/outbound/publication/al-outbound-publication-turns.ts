import type { ALOutboundStagedPublication } from './al-outbound-staged-publication.ts';
import { computeALPublicationHandOver } from './compute-al-publication-hand-over.ts';

/** How many streams have a place in one lane; past it, the first one that holds nothing loses its place. */
const MAX_KEPT_TURNS = 1_024;

/** How long a lane that a limit of the session refused counts on being told of the next refusal (D1381). */
const TOLD_OF_LIMIT_MS = 10_000;

export namespace ALOutboundPublicationTurns {
    /** One stream's staged values, oldest first; a stream that waits for its turn can hold none. */
    export interface Stream<TContext> {
        readonly streamKey: string;
        readonly values: readonly ALOutboundStagedPublication<TContext>[];
    }
}

/**
 * The streams of one live channel in the order of their turns (D478, D1381). A stream joins at the end when it is first
 * staged, and goes back to the end once an opportunity used its turn. One whose values expired or were cancelled before
 * that, or that a limit of the session or the stage's limit of streams refused, keeps its place and holds nothing there
 * until it is staged again.
 */
export class ALOutboundPublicationTurns<TContext> {
    private readonly streams = new Map<string, readonly ALOutboundStagedPublication<TContext>[]>();
    /** The last opportunity a limit of the session refused a value of. */
    private limitRefusedAtMs: number | undefined;
    /** Where among the streams of a selection the next spread hand-over starts, from 0 up to but not including 1. */
    private spread = 0;

    /** Every stream with a place, those that hold nothing included, in the order of their turns. */
    getStreams(): readonly ALOutboundPublicationTurns.Stream<TContext>[] {
        return [...this.streams].map(([streamKey, values]) => ({ streamKey, values }));
    }

    getHoldingStreams(): readonly ALOutboundPublicationTurns.Stream<TContext>[] {
        return this.getStreams().filter(({ values }) => values.length > 0);
    }

    getValues(streamKey: string): readonly ALOutboundStagedPublication<TContext>[] {
        return this.streams.get(streamKey) ?? [];
    }

    /** Moves no turn; only a stream new to the lane, which joins at the end, can take it past `MAX_KEPT_TURNS`. */
    setValues(streamKey: string, values: readonly ALOutboundStagedPublication<TContext>[]): void {
        if (!this.streams.has(streamKey) && this.streams.size >= MAX_KEPT_TURNS) {
            this.forgetFirstEmptyStream();
        }
        this.streams.set(streamKey, values);
    }

    /** The stream whose turn is last of those that hold values, unless the turn of `streamKey` is later still. */
    findYieldingStream(streamKey: string): ALOutboundPublicationTurns.Stream<TContext> | undefined {
        if (!this.streams.has(streamKey)) {
            return undefined;
        }
        const last = this.getStreams().findLast((stream) => stream.streamKey === streamKey || stream.values.length > 0);
        return last?.streamKey === streamKey ? undefined : last;
    }

    /**
     * A lane that is told what a limit refused hands over in the order of the turns, which that answer keeps fair. Any
     * other lane starts at another stream each time, because the WS server may refuse the tail unheard.
     */
    takeHandOver(
        selected: readonly ALOutboundStagedPublication<TContext>[],
        atMs: number
    ): readonly ALOutboundStagedPublication<TContext>[] {
        if (this.limitRefusedAtMs !== undefined && atMs - this.limitRefusedAtMs < TOLD_OF_LIMIT_MS) {
            return selected;
        }
        const { ordered, nextSpread } = computeALPublicationHandOver({ selected, spread: this.spread });
        this.spread = nextSpread;
        return ordered;
    }

    /**
     * Each stream of the hand-over goes to the end with what it still holds, in the order given, unless its place was
     * forgotten or a limit of the session refused every value it gave.
     */
    endTurns(
        handedOver: readonly ALOutboundStagedPublication<TContext>[],
        refusedAtLimit: readonly ALOutboundStagedPublication<TContext>[],
        atMs: number
    ): void {
        if (refusedAtLimit.length > 0) {
            this.limitRefusedAtMs = atMs;
        }
        const used = handedOver.filter((value) => !refusedAtLimit.includes(value));
        for (const streamKey of new Set(used.map((value) => value.streamKey))) {
            const values = this.streams.get(streamKey);
            if (values !== undefined) {
                this.streams.delete(streamKey);
                this.streams.set(streamKey, values);
            }
        }
    }

    private forgetFirstEmptyStream(): void {
        const empty = this.getStreams().find(({ values }) => values.length === 0);
        if (empty !== undefined) {
            this.streams.delete(empty.streamKey);
        }
    }
}
