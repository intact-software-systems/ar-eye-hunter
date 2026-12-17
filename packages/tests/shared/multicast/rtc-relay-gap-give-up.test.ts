import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALControlMessage, parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import type { StatedSkip } from '../alm/inbound/held-track-steps.ts';
import { publishOrderedFromOrigin } from './rtc-relay-chain-test-support.ts';
import {
    advanceChainBy,
    createGapChain,
    drainChainUntilQuiet,
    forwardTrack,
    receiveAtLeaf,
    type GapChain
} from './rtc-relay-gap-chain-fixture.ts';

const START_MS = Date.UTC(2026, 11, 12, 12);
const STEP_MS = 250;
const RUN_MS = 20_000;
/** The origin's later sends of the track, by the instant it sends each. */
const LATER_SENDS: Readonly<Record<number, number>> = { 3_000: 4, 5_000: 5, 12_000: 6 };

/** How many copies of each link the pump has passed on. */
interface Cursor {
    originToRelay: number;
    relayToLeaf: number;
    leafToRelay: number;
    relayToOrigin: number;
}

/** What each link loses. */
interface Loss {
    /** A data copy on the link from the relay to the leaf, by its sequence, its count on that link and the instant. */
    readonly toLeaf: (seq: number, copy: number, atMs: number) => boolean;
    /** A control on the link from the relay to the origin, by the instant. */
    readonly toOrigin: (atMs: number) => boolean;
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START_MS);
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

// D1109, rule 1, over the real RTC origin, relay and leaf: a leaf that delivered 1 and misses 2 gives it up at its last
// renewal timer and delivers the track's later sends in order, whatever stopped 2 from coming.
describe('a leaf behind a relay that delivered 1 and misses 2, which its origin never fills', () => {
    it.each<{ readonly name: string; readonly ttlMsBySeq: Readonly<Record<number, number>>; readonly loss: Loss; }>([
        {
            name: '2 lives 2 s and every copy of it is lost until then',
            ttlMsBySeq: { 2: 2_000 },
            loss: { toLeaf: (seq, _copy, atMs) => seq === 2 && atMs < 2_500, toOrigin: () => false }
        },
        {
            name: 'every copy of 2 is lost, so the repair budget is spent',
            ttlMsBySeq: {},
            loss: { toLeaf: (seq) => seq === 2, toOrigin: () => false }
        },
        {
            name: '2 is lost once and no gap request reaches the origin, which is gone or reloaded without its row',
            ttlMsBySeq: {},
            loss: { toLeaf: (seq, copy) => seq === 2 && copy === 1, toOrigin: () => true }
        }
    ])('gives 2 up and delivers 3 to 6 in order when $name', async ({ ttlMsBySeq, loss }) => {
        const gap = await createGapChain({ ack: 'none', ttlMsBySeq });

        await runChain(gap, loss);

        expect(readDelivered(gap)).toEqual([1, 3, 4, 5, 6]);
    }, 180_000);

    // The price of the bound (D1109): a copy of 2 that reaches the leaf after the give-up, by a slow route, is dropped
    // below its position, never delivered out of order.
    it('drops a copy of 2 that arrives after the give-up', async () => {
        const gap = await createGapChain({ ack: 'none' });
        const lost = await runChain(gap, { toLeaf: (seq, copy) => seq === 2 && copy === 1, toOrigin: () => true });

        await gap.leaf.receive(lost[0]!, 'r');
        await drainChainUntilQuiet(gap);

        expect(readDelivered(gap)).toEqual([1, 3, 4, 5, 6]);
        expect(readAdmissionOutcomes(gap, lost[0]!.id.msgId)).toEqual(['rejected/Ordering runtime rejected message as stale']);
    }, 180_000);

    // What the sender's receipt reports for a message its recipient gave up: no `delivered` from the leaf, and the
    // receipt ends exhausted, as it did before the bound for a message whose every copy was lost.
    it('confirms no receipted 2 that it gave up, and the origin\'s receipt for 2 ends exhausted', async () => {
        const gap = await createGapChain({ ack: 'receiver' });

        await runChain(gap, { toLeaf: (seq) => seq === 2, toOrigin: () => false });

        expect(readDelivered(gap)).toEqual([1, 3, 4, 5, 6]);
        const settlements = readSettlements(gap, gap.frames[1]!.id.msgId);
        expect(settlements.filter((statement) => statement === 'acknowledgement:c')).toEqual([]);
        expect(settlements).toContain('receipt-exhausted');
    }, 180_000);
});

// Ruled 2026-12-16 (expired first), over the real RTC receiver: a page whose application listens only after 1 and 2
// expired held states them expired through the same listener and delivers 3.
describe('a leaf whose application listens only after the first copies of its track expired', () => {
    it('states 1 and 2 expired and delivers 3', async () => {
        const gap = await createGapChain({ ack: 'none', ttlMsBySeq: { 1: 2_000, 2: 2_000 } });
        gap.leaf.stopListening();
        await forwardTrack(gap, [1, 2, 3]);
        const forwarded = await gap.relay.readSent('c');
        for (const seq of [1, 2]) {
            await gap.leaf.receiveUnsettled(forwarded.find((copy) => copy.ordering?.seq === seq)!, 'r');
        }
        await advanceChainBy(gap, 3_000);

        gap.leaf.listen();
        await receiveAtLeaf(gap, [3]);
        await advanceChainBy(gap, 20_000);

        expect(readDelivered(gap)).toEqual([3]);
        expect(readSkips(gap)).toEqual([{ fromSeq: 1, throughSeq: 2, reason: 'held-message-expired' }]);
    }, 180_000);
});

/** Steps the chain for 20 s, the origin sending 4, 5 and 6 on the way; answers the copies of 2 the leaf lost. */
async function runChain(gap: GapChain, loss: Loss): Promise<readonly ALMessage[]> {
    const cursor: Cursor = { originToRelay: 0, relayToLeaf: 0, leafToRelay: 0, relayToOrigin: 0 };
    const copies = new Map<number, number>();
    const lostSeconds: ALMessage[] = [];
    const pump = async (): Promise<void> => {
        for (let moved = true; moved;) {
            const before = { ...cursor };
            for (const message of gap.chain.origin.channels.r!.sent.slice(cursor.originToRelay)) {
                cursor.originToRelay += 1;
                await gap.relay.receive(message, 'a');
            }
            await drainChainUntilQuiet(gap);
            for (const message of (await gap.relay.readSent('c')).slice(cursor.relayToLeaf)) {
                cursor.relayToLeaf += 1;
                const seq = parseALControlMessage(message) === undefined ? message.ordering?.seq : undefined;
                if (seq !== undefined) {
                    copies.set(seq, (copies.get(seq) ?? 0) + 1);
                    if (loss.toLeaf(seq, copies.get(seq)!, Date.now() - START_MS)) {
                        lostSeconds.push(...(seq === 2 ? [message] : []));
                        continue;
                    }
                }
                await gap.leaf.receive(message, 'r');
            }
            await drainChainUntilQuiet(gap);
            for (const message of (await gap.leaf.readSent('r')).slice(cursor.leafToRelay)) {
                cursor.leafToRelay += 1;
                await gap.relay.receive(message, 'c');
            }
            await drainChainUntilQuiet(gap);
            for (const message of (await gap.relay.readSent('a')).slice(cursor.relayToOrigin)) {
                cursor.relayToOrigin += 1;
                if (decodeALControlMessage(message).right !== undefined && !loss.toOrigin(Date.now() - START_MS)) {
                    await gap.chain.origin.manager.acceptControlMessage(message);
                }
            }
            await drainChainUntilQuiet(gap);
            moved = JSON.stringify(before) !== JSON.stringify(cursor);
        }
    };
    await pump();
    for (let atMs = STEP_MS; atMs <= RUN_MS; atMs += STEP_MS) {
        await vi.advanceTimersByTimeAsync(STEP_MS);
        const seq = LATER_SENDS[atMs];
        if (seq !== undefined) {
            await publishOrderedFromOrigin({ origin: gap.chain.origin, seq, ack: 'none', reliability: 'at-least-once' });
        }
        await pump();
    }
    return lostSeconds;
}

function readDelivered(gap: GapChain): readonly (number | undefined)[] {
    return gap.leaf.delivered.map((message) => message.ordering?.seq);
}

/** The skips the leaf stated, in the order it stated them. */
function readSkips(gap: GapChain): readonly StatedSkip[] {
    return gap.leaf.diagnostics.flatMap((event) =>
        event.kind === 'ordering-skip'
            ? [{ fromSeq: event.fromSeq, throughSeq: event.throughSeq, reason: event.reason }]
            : []
    );
}

/** Each admission outcome the leaf stated for the message `msgId`, as its outcome and reason. */
function readAdmissionOutcomes(gap: GapChain, msgId: string): readonly string[] {
    return gap.leaf.diagnostics.flatMap((event) => event.kind === 'admission-outcome' && event.msgId === msgId ? [`${event.outcome}/${event.reason}`] : []);
}

/** Each settlement the origin stated of the message `msgId`: its kind, and the recipients an acknowledgement confirms. */
function readSettlements(gap: GapChain, msgId: string): readonly string[] {
    return gap.chain.origin.settlements.flatMap((settlement) => {
        if (settlement.msgId !== msgId) {
            return [];
        }
        return [
            settlement.kind === 'acknowledgement'
                ? `acknowledgement:${settlement.confirmedRecipientPeerIds.join(',')}`
                : settlement.kind
        ];
    });
}

/**
 * The room after another page joined, its snapshot moved on by `by` and its roster by `rosterBy`, with the origin's
 * session or without it.
 */
function toRoomAfterJoin(snapshot: GroupSnapshot, by: number, rosterBy: number, originConnected: boolean): GroupSnapshot {
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            snapshotVersion: snapshot.group.snapshotVersion + by,
            rosterVersion: snapshot.group.rosterVersion + rosterBy
        },
        activeSessions: snapshot.activeSessions.filter((session) => originConnected || session.sessionId !== 'a')
    };
}

/** The origin sends `seq`, which the relay forwards and the leaf receives, then the chain runs `thenMs`. */
async function sendThroughChain(gap: GapChain, seq: number, thenMs: number): Promise<void> {
    const before = gap.chain.origin.channels.r!.sent.length;
    await publishOrderedFromOrigin({
        origin: gap.chain.origin,
        seq,
        ack: 'none',
        reliability: 'at-least-once',
        ttlMs: 60_000,
        rosterVersion: 1
    });
    await advanceChainBy(gap, 500);
    for (const copy of gap.chain.origin.channels.r!.sent.slice(before)) {
        await gap.relay.receive(copy, 'a');
    }
    await advanceChainBy(gap, 500);
    await receiveAtLeaf(gap, [seq]);
    await advanceChainBy(gap, thenMs);
}

// Fourth review of #1185, finding 1: the leaf's last timer over 2 falls while its room has no session for the origin and
// its roster moved on, so the copy it would enter at may not be delivered then. It waits and goes on once the origin is
// back. Every send carries the roster the origin held, as a browser stamps it.
describe('a leaf whose last timer falls while the origin is out of its room', () => {
    it.each([
        { name: 'never away', away: undefined },
        { name: 'away from 1 s to 5 s', away: { fromMs: 1_000, forMs: 4_000 } },
        { name: 'away from 5 s to 12 s, over the last timer', away: { fromMs: 5_000, forMs: 7_000 } }
    ])('gives 2 up and delivers the rest, the origin $name', async ({ away }) => {
        const gap = await createGapChain({ ack: 'none', ttlMsBySeq: { 3: 60_000 }, rosterVersion: 1 });
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        const room = gap.chain.snapshot;
        if (away === undefined) {
            await advanceChainBy(gap, 15_000);
        }
        else {
            await advanceChainBy(gap, away.fromMs);
            gap.leaf.acceptSnapshot(toRoomAfterJoin(room, 100, 100, false));
            await advanceChainBy(gap, away.forMs);
            gap.leaf.acceptSnapshot(toRoomAfterJoin(room, 101, 101, true));
            await advanceChainBy(gap, 15_000 - away.fromMs - away.forMs);
        }
        for (const seq of [4, 5, 6]) {
            await sendThroughChain(gap, seq, 12_000);
        }
        await advanceChainBy(gap, 10_000);

        expect(gap.leaf.delivered.map((msg) => msg.ordering?.seq)).toEqual([1, 3, 4, 5, 6]);
        expect(readSkips(gap)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
    }, 180_000);
});

// Fifth review of #1185, F1: the origin's session leaves presence while the roster does not move, so the leaf refuses the
// copy its last timer would enter at as not yet in sync. The leaf waits, spending no attempt, for as long as the origin
// is away, and goes on once it is back.
describe('a leaf whose origin is out of presence for six minutes, the roster unmoved', () => {
    it('gives 2 up and delivers the rest once the origin is back', async () => {
        const gap = await createGapChain({ ack: 'none', ttlMsBySeq: { 3: 900_000 }, rosterVersion: 1 });
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        const room = gap.chain.snapshot;
        await advanceChainBy(gap, 5_000);
        for (let awayMs = 0, by = 100; awayMs < 360_000; awayMs += 5_000, by += 1) {
            gap.leaf.acceptSnapshot(toRoomAfterJoin(room, by, 0, false));
            await advanceChainBy(gap, 5_000);
        }
        gap.leaf.acceptSnapshot(toRoomAfterJoin(room, 1_000, 0, true));
        await advanceChainBy(gap, 10_000);
        for (const seq of [4, 5]) {
            await sendThroughChain(gap, seq, 12_000);
        }

        expect(gap.leaf.delivered.map((msg) => msg.ordering?.seq)).toEqual([1, 3, 4, 5]);
        expect(readSkips(gap)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
    }, 400_000);
});
