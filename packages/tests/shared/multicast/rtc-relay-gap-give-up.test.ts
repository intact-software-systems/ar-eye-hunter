import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { decodeALControlMessage, parseALControlMessage } from '@shared/al-contracts/al-control.ts';

import { publishOrderedFromOrigin } from './rtc-relay-chain-test-support.ts';
import { createGapChain, drainChainUntilQuiet, type GapChain } from './rtc-relay-gap-chain-fixture.ts';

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
    it.each([
        {
            name: '2 lives 2 s and every copy of it is lost until then',
            ttlMsBySeq: { 2: 2_000 },
            loss: { toLeaf: (seq: number, _copy: number, atMs: number) => seq === 2 && atMs < 2_500, toOrigin: () => false }
        },
        {
            name: 'every copy of 2 is lost, so the repair budget is spent',
            ttlMsBySeq: {},
            loss: { toLeaf: (seq: number) => seq === 2, toOrigin: () => false }
        },
        {
            name: '2 is lost once and no gap request reaches the origin, which is gone or reloaded without its row',
            ttlMsBySeq: {},
            loss: { toLeaf: (seq: number, copy: number) => seq === 2 && copy === 1, toOrigin: () => true }
        }
    ])('gives 2 up and delivers 3 to 6 in order when $name', async ({ ttlMsBySeq, loss }) => {
        const gap = await createGapChain({ ack: 'none', ttlMsBySeq });

        await runChain(gap, loss);

        expect(readDelivered(gap)).toEqual([1, 3, 4, 5, 6]);
    }, 180_000);

    // The price of the bound (D1109, requirement 4): a copy of 2 that arrives after the give-up is dropped below the
    // leaf's position, never delivered out of order.
    it('drops the copy of 2 that its renewal draws after the give-up', async () => {
        const gap = await createGapChain({ ack: 'none' });

        const copiesOfSecond = await runChain(gap, {
            toLeaf: (seq, _copy, atMs) => seq === 2 && atMs < 12_000,
            toOrigin: () => false
        });

        expect(readDelivered(gap)).toEqual([1, 3, 4, 5, 6]);
        expect(copiesOfSecond).toBeGreaterThan(0);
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

/** Steps the chain for 20 s, the origin sending 4, 5 and 6 on the way; answers how many copies of 2 reached the leaf. */
async function runChain(gap: GapChain, loss: Loss): Promise<number> {
    const cursor: Cursor = { originToRelay: 0, relayToLeaf: 0, leafToRelay: 0, relayToOrigin: 0 };
    const copies = new Map<number, number>();
    let copiesOfSecond = 0;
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
                        continue;
                    }
                    copiesOfSecond += seq === 2 ? 1 : 0;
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
    return copiesOfSecond;
}

function readDelivered(gap: GapChain): readonly (number | undefined)[] {
    return gap.leaf.delivered.map((message) => message.ordering?.seq);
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
