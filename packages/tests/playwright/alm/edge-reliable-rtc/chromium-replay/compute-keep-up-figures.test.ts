import { describe, expect, it } from 'vitest';

import {
    computeKeepUpFigures,
    type KeepUpFigures
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/chromium-replay/compute-keep-up-figures.ts';
import type { NeighbourFrame, PageReplay } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/chromium-replay/page-replay.ts';
import { EDGE_TRIAL_CONFIRMATION_TYPE_ID, EDGE_TRIAL_DATA_TYPE_ID } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { toConfirmationBundles } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/page/confirmation-bundle.ts';
import type { RecordedNote } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/record-page.ts';
import { createTrialParticipant } from '../edge-trial-run-fixture.ts';

const SELF = 'self';
const CHANNEL = { link: 'p1/1', label: 'reliable', by: 'peer' } as const;
const REPLAY: PageReplay = {
    folder: '',
    name: 'p5',
    chromium: '',
    firstMs: 0,
    lastMs: 20_000,
    endMs: 30_000,
    epochMs: 0,
    costs: [
        { atMs: 0, taskS: 1, threads: { main: 1_000 } },
        { atMs: 20_000, taskS: 3, threads: { main: 3_000, late: 1_000 } }
    ],
    record: { ...createTrialParticipant('p5'), sessionId: SELF },
    roomCheck: { put: 0, gaps: 0, checked: 0, wrong: 0 },
    seen: {
        pinned: 0,
        unpinned: {},
        tries: { 'reliable sent: ': 9, 'reliable dropped: Back pressure': 2, 'reliable closed: ': 1 },
        sent: 9,
        sentPastLimit: 0,
        sentOverLimit: 0,
        mostUnsent: 0
    },
    socketFrames: { end: '', clocks: 0, in: 0, out: 0, outBytes: 0, waiting: 0, latestMs: 0 },
    errors: [],
    consoleLines: {},
    odd: [],
    asked: [],
    unasked: [],
    peer: { sent: 0, sentBytes: 0, lateMs: [], unsent: 0, held: 0, neverFreed: 0, opened: [], copies: [] },
    got: []
};

interface Frame {
    readonly atMs: number;
    readonly text: string;
}

function toText(typeId: string, senderId: string, resource: object): string {
    return JSON.stringify({ id: { msgId: `${typeId}-${senderId}`, senderId }, payload: { typeId, resource: JSON.stringify(resource) } });
}

/** The copy of message `position` of the one sender, which came at `position` seconds. */
function toCopy(position: number, lowestOpenPosition = 1): Frame {
    const resource = { stream: 's', position, lowestOpenPosition, payload: { key: `p1-${position}` } };
    return { atMs: position * 1_000, text: toText(EDGE_TRIAL_DATA_TYPE_ID, 'p1', resource) };
}

function toConfirmation(confirmer: string, position: number): string {
    return toText(EDGE_TRIAL_CONFIRMATION_TYPE_ID, confirmer, {
        confirmations: [{ senderId: 'p1', stream: 's', ranges: [[position, position]] }]
    });
}

/** Each message confirmed by the page and by a neighbour behind it, `afterMs` after it came. */
function confirmAll(positions: readonly number[], afterMs: number): readonly Frame[] {
    return positions.flatMap((position) => [SELF, 'far'].map((confirmer) => ({ atMs: position * 1_000 + afterMs, text: toConfirmation(confirmer, position) })));
}

function computeFigures(
    { copies, bench, live }: { readonly copies: readonly Frame[]; readonly bench: readonly Frame[]; readonly live: readonly Frame[]; }
): KeepUpFigures {
    const notes: readonly RecordedNote[] = [
        ...copies.map((frame) => ({ kind: 'rtc-in', ...CHANNEL, ...frame }) as const),
        ...bench.map((frame) => ({ kind: 'rtc-out', ...CHANNEL, ...frame }) as const)
    ];
    const got = live.map((frame): NeighbourFrame => ({ link: 'p1/1', channel: 'peer/reliable', ...frame }));
    const cameLive = copies.map(({ atMs }, index): [string, number] => [`p1-${index + 1}`, atMs]);
    return computeKeepUpFigures({
        recording: { epochMs: 0, notes },
        replay: { ...REPLAY, got, peer: { ...REPLAY.peer, copies: cameLive } }
    });
}

describe('the figures of a replayed page', () => {
    const positions = [1, 2, 3, 4];
    const copies = positions.map((position) => toCopy(position));
    const bench = confirmAll(positions, 50);

    it('says that a page keeps up which sends what is due soon after each message', () => {
        expect(computeFigures({ copies, bench, live: confirmAll(positions, 100) })).toMatchObject({
            keepsUp: true,
            due: 8,
            sentInTime: 8,
            live: { halfMs: 100, p95Ms: 100 },
            bench: { halfMs: 50, p95Ms: 50 },
            fullyConfirmedMessages: 4,
            messages: 4,
            mainThreadPercent: 10,
            allThreadsPercent: 15,
            triesRefused: 3
        });
    });

    it('says that a page does not keep up when half of the messages take longer than 500 ms', () => {
        expect(computeFigures({ copies, bench, live: confirmAll(positions, 500) }).keepsUp).toBe(true);
        expect(computeFigures({ copies, bench, live: confirmAll(positions, 501) }).keepsUp).toBe(false);
    });

    it('says that a page does not keep up which sends less than 95 % before the last message came', () => {
        const live = [...confirmAll([1, 2, 3], 100), ...confirmAll([4], 17_000)];

        expect(computeFigures({ copies, bench, live })).toMatchObject({
            keepsUp: false,
            due: 8,
            sentInTime: 6,
            live: { halfMs: 100 },
            fullyConfirmedMessages: 4
        });
    });

    it('counts a message without its last confirmation as late, and not as absent', () => {
        const live = confirmAll(positions, 100).slice(0, 5);

        expect(computeFigures({ copies, bench, live })).toMatchObject({
            live: { halfMs: 100, p95Ms: Infinity },
            fullyConfirmedMessages: 2,
            messages: 4
        });
    });

    it('leaves a confirmation that the bench sent more than a second late out of the count and of the time', () => {
        const repeated = positions.map((position) => ({ atMs: position * 1_000 + 1_001, text: toConfirmation('moved', position) }));
        const liveRepeated = repeated.map(({ atMs, text }) => ({ atMs: atMs + 2_000, text }));
        const live = [...confirmAll(positions, 100), ...liveRepeated];

        expect(computeFigures({ copies, bench: [...bench, ...repeated], live })).toMatchObject({
            keepsUp: true,
            due: 8,
            sentInTime: 8,
            live: { halfMs: 100, p95Ms: 100 },
            asFirstRead: { keepsUp: false, halfMs: 3_001 },
            notDue: { noLongerAskedFor: 0, lateOnBench: 4 }
        });
    });

    it('asks no confirmation of the page itself for a message that the sender closed, but still one that it passes on', () => {
        // The fourth copy says that the sender waits for nobody on the first two.
        const closing = [...copies.slice(0, 3), toCopy(4, 3)];
        const live = confirmAll(positions, 100).slice(4);

        expect(computeFigures({ copies: closing, bench, live })).toMatchObject({
            due: 6,
            sentInTime: 4,
            fullyConfirmedMessages: 2,
            messages: 4,
            notDue: { noLongerAskedFor: 2, lateOnBench: 0 }
        });
    });

    it('reads every confirmation of a joined frame', () => {
        const [joined, ...others] = toConfirmationBundles([toConfirmation(SELF, 1), toConfirmation('far', 1)]);
        const live = [{ atMs: 1_100, text: joined! }, ...confirmAll([2, 3, 4], 100)];

        expect(others).toEqual([]);
        expect(computeFigures({ copies, bench, live })).toMatchObject({ due: 8, sentInTime: 8 });
    });
});
