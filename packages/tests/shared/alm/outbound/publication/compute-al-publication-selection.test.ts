import { describe, expect, it } from 'vitest';

import { computeALPublicationSelection } from '@shared/alm/outbound/publication/compute-al-publication-selection.ts';

interface TestValue {
    readonly id: string;
    readonly bytes: number;
    readonly expiresAtMs: number;
}

const NOW_MS = 1_000;
const WIDE_DRAIN = { messages: 64, bytes: 4096 };

function createValue(id: string, bytes = 10, expiresAtMs = NOW_MS + 1_000): TestValue {
    return { id, bytes, expiresAtMs };
}

function toIds(values: readonly TestValue[]): readonly string[] {
    return values.map((value) => value.id);
}

describe('computeALPublicationSelection', () => {
    it('selects each stream oldest first, in the order of their turns, when the budget holds them all', () => {
        const selection = computeALPublicationSelection({
            streams: [[createValue('a1'), createValue('a2')], [createValue('b1')]],
            drain: WIDE_DRAIN,
            nowMs: NOW_MS
        });

        expect(toIds(selection.selected)).toEqual(['a1', 'a2', 'b1']);
        expect(selection.remaining).toEqual([[], []]);
        expect(selection.expired).toEqual([]);
    });

    it('stops at the message budget and leaves the rest staged in their streams', () => {
        const selection = computeALPublicationSelection({
            streams: [[createValue('a1'), createValue('a2')], [createValue('b1')]],
            drain: { messages: 2, bytes: 4096 },
            nowMs: NOW_MS
        });

        expect(toIds(selection.selected)).toEqual(['a1', 'a2']);
        expect(selection.remaining.map(toIds)).toEqual([[], ['b1']]);
    });

    it('stops at the first value the byte budget cannot hold, even when a later one would fit', () => {
        const selection = computeALPublicationSelection({
            streams: [[createValue('a1', 40), createValue('a2', 40)], [createValue('b1', 10)]],
            drain: { messages: 64, bytes: 60 },
            nowMs: NOW_MS
        });

        expect(toIds(selection.selected)).toEqual(['a1']);
        expect(selection.remaining.map(toIds)).toEqual([['a2'], ['b1']]);
    });

    it('lists the values whose deadline has passed and spends no budget on them', () => {
        const selection = computeALPublicationSelection({
            streams: [[createValue('a1', 10, NOW_MS), createValue('a2')], [createValue('b1', 10, NOW_MS - 1)]],
            drain: { messages: 1, bytes: 4096 },
            nowMs: NOW_MS
        });

        expect(toIds(selection.expired)).toEqual(['a1', 'b1']);
        expect(toIds(selection.selected)).toEqual(['a2']);
        expect(selection.remaining).toEqual([[], []]);
    });

    it('passes over a stream that holds nothing and keeps its place among what remains', () => {
        const selection = computeALPublicationSelection({
            streams: [[], [createValue('b1', 10, NOW_MS)], [createValue('c1'), createValue('c2')]],
            drain: { messages: 1, bytes: 4096 },
            nowMs: NOW_MS
        });

        expect(toIds(selection.expired)).toEqual(['b1']);
        expect(toIds(selection.selected)).toEqual(['c1']);
        expect(selection.remaining.map(toIds)).toEqual([[], [], ['c2']]);
    });
});
