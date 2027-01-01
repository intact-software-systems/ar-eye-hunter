import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '../../../setup-browser-indexeddb.ts';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALEdgeCopy } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';

import { EdgeSavedSends } from '@shared/alm/edge-delivery/edge-saved-sends.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_VOLATILE_SESSION_LIMITS, ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';

import { createOriginSnapshot, toOriginDirectedSnapshot, toOriginSnapshotAfterLeave } from '../../multicast/rtc-origin-overlay-fixture.ts';
import { createTakeableDurableWorkOwnership } from '../checkpoint/al-checkpoint-test-support.ts';
import { createRoomSend, EdgeRoom, type EdgeRoomFrame } from './edge-delivery-room-fixture.ts';

/** `a` reaches `d` and `e` over the relay `b` alone. */
const TREE = { a: ['b', 'c'], b: ['a', 'd', 'e'], c: ['a'], d: ['b'], e: ['b'] };

const BOTH_WAYS = [
    ['this way', undefined],
    ['today\'s way', []]
] as const;

function createSavedSend(text: string, change: Partial<ALMessage> = {}): ALMessage {
    return { ...createRoomSend('a', text), qos: { durability: { algo: 'local-checkpoint' } }, ...change };
}

function createSavingRoom(sendingSessionIds: readonly string[] | undefined): EdgeRoom {
    return new EdgeRoom({ layout: TREE, sendingSessionIds, savedSendsDbName: crypto.randomUUID() });
}

/** How long after the send another carrier got its turn, when the page freezes, wakes and reloads for 40 s, and nobody reaches `d`. */
async function measureHandOverMs(
    sendingSessionIds: readonly string[] | undefined,
    { frozenMs, runsMs }: { readonly frozenMs: number; readonly runsMs: number; }
): Promise<number | undefined> {
    const sentAtMs = Date.now();
    const endsAtMs: number[] = [];
    const room = new EdgeRoom({
        layout: TREE,
        sendingSessionIds,
        savedSendsDbName: crypto.randomUUID(),
        onSettlement: (sessionId, { kind, atMs }) => {
            if (sessionId === 'a' && kind === 'receipt-exhausted') {
                endsAtMs.push(atMs);
            }
        }
    });
    room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
    await room.page('a').enqueue(createSavedSend('hello'), 'hand-over');
    await room.run(300, 100);
    while (endsAtMs.length === 0 && Date.now() < sentAtMs + 40_000) {
        await room.freeze('a');
        await room.run(frozenMs, 100);
        await room.wake('a', 'timers');
        await room.run(runsMs, 100);
        await room.reload('a');
        await room.run(100, 100);
    }
    return endsAtMs[0] && endsAtMs[0] - sentAtMs;
}

/** What the storage holds of `message` lost a field. */
function corruptSavedRow({ id }: ALMessage): void {
    const read = IndexedDbAdmissionBackend.prototype.readNamespaceRows;
    vi.spyOn(IndexedDbAdmissionBackend.prototype, 'readNamespaceRows').mockImplementation(async function (this: IndexedDbAdmissionBackend, selection) {
        const { rows, workRows } = await read.call(this, selection);
        return { rows: rows.map((row) => row.key.includes(id.msgId) ? { ...row, value: { message: null } } : row), workRows };
    });
}

/** What a page sends of its own messages, past the relays too. */
function isSentByA({ message }: EdgeRoomFrame): boolean {
    return message.id.senderId === 'a';
}

describe('a saved room send over RTC whose page reloads', () => {
    beforeEach(() => {
        // The storage answers in turns of the event loop, which no fake timer drives.
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('goes this way under its own id, and is saved', async () => {
        const room = createSavingRoom(undefined);
        const message = createSavedSend('hello');
        const admitted = await room.page('a').enqueue(message);
        await room.run(200);

        expect(admitted.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(room.carried.filter(isSentByA).every(({ message: frame }) => isALEdgeCopy(frame))).toBe(true);
        expect(room.deliveredIds('d')).toEqual([message.id.msgId]);
    });

    it('is still handed to the next page when the page goes after its time was over and before another carrier had it', async () => {
        const room = createSavingRoom(undefined);
        room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
        const message = createSavedSend('hello');
        await room.page('a').enqueue(message, 'hand-over');
        await room.run(8_300, 100);
        expect(room.readReceipts('a', message).at(-1)?.kind).toBe('receipt-exhausted');

        const watched: string[] = [];
        await room.reload('a', { watch: (resumed) => watched.push(...resumed.map(({ id }) => id.msgId)) });

        expect(watched).toEqual([message.id.msgId]);
    });

    describe.each(BOTH_WAYS)('over %s', (_name, sendingSessionIds) => {
        it('goes on to the one player who misses it, and reaches nobody else again', async () => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
            const message = createSavedSend('hello');
            await room.page('a').enqueue(message);
            await room.run(1_200, 100);
            room.loses = () => false;

            await room.reload('a');
            await room.run(3_000, 100);

            expect(Object.keys(TREE).map((id) => room.deliveredIds(id).length)).toEqual([0, 1, 1, 1, 1]);
            expect(room.readReceipts('a', message).at(-1)).toMatchObject({ kind: 'acknowledgement', complete: true });
        });

        it('goes on to the leader of the room, and ends as a leader receipt', async () => {
            const snapshot = toOriginDirectedSnapshot(createOriginSnapshot(Object.keys(TREE), 4), 'd', Date.now());
            const room = new EdgeRoom({ layout: TREE, snapshot, sendingSessionIds, savedSendsDbName: crypto.randomUUID() });
            room.loses = ({ toPeerId }) => toPeerId === 'd';
            const message = createSavedSend('shot', { delivery: { reliability: 'at-least-once', ack: 'group-leader' } });
            await room.page('a').enqueue(message);
            await room.run(1_200, 100);
            room.loses = () => false;

            await room.reload('a');
            await room.run(3_000, 100);

            expect(Object.keys(TREE).filter((id) => room.deliveredIds(id).length > 0)).toEqual(['d']);
            expect(room.readReceipts('a', message).at(-1)).toMatchObject({ mode: 'leader', expectedRecipientPeerIds: ['d'], complete: true });
        });

        it.each([1_000, 5_000])('ends 8 s after it was sent, when the page reloads at once after %i ms', async (reloadsAfterMs) => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
            const message = createSavedSend('hello');
            const sentAtMs = Date.now();
            await room.page('a').enqueue(message, 'hand-over');
            await room.run(reloadsAfterMs, 100);

            await room.reload('a');
            await room.run(9_000, 100);

            const end = room.readReceipts('a', message).find(({ kind }) => kind === 'receipt-exhausted');
            expect(end).toMatchObject({ unconfirmedPeerIds: ['d'] });
            expect(Math.abs(end!.atMs - sentAtMs - 8_000)).toBeLessThan(300);
        });

        it('ends at that time too, and names who is missing, when no link comes back after the reload', async () => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = isSentByA;
            const message = createSavedSend('hello');
            const sentAtMs = Date.now();
            await room.page('a').enqueue(message);
            // Nobody confirmed and no copy fell due again yet, so the page saved it when it left.
            await room.run(1_200, 100);

            await room.reload('a', { openingPeerIds: ['b', 'c'] });
            await room.run(9_000, 100);

            const end = room.readReceipts('a', message).find(({ kind }) => kind === 'receipt-exhausted');
            expect(end).toMatchObject({ unconfirmedPeerIds: expect.arrayContaining(['d']) });
            expect(Math.abs(end!.atMs - sentAtMs - 8_000)).toBeLessThan(1_000);
        });

        it.each(['stays', 'has left the room'])(
            'ends 8 s after it was sent, when the page reloads at once after 7 s and the missing player %s',
            async (player) => {
                const room = createSavingRoom(sendingSessionIds);
                room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
                const message = createSavedSend('hello');
                const sentAtMs = Date.now();
                await room.page('a').enqueue(message, 'hand-over');
                await room.run(300, 100);
                if (player === 'has left the room') {
                    room.page('a').acceptSnapshot(toOriginSnapshotAfterLeave(createOriginSnapshot(Object.keys(TREE), 4), 'd'));
                }
                await room.run(6_700, 100);

                await room.reload('a');
                await room.run(9_000, 100);

                const end = room.readReceipts('a', message).find(({ kind }) => kind === 'receipt-exhausted');
                expect(Math.abs(end!.atMs - sentAtMs - 8_000)).toBeLessThan(300);
            }
        );

        it('ends at that time too when the page reloads twice and its links take a while each time', async () => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
            const message = createSavedSend('hello');
            const sentAtMs = Date.now();
            await room.page('a').enqueue(message);
            await room.run(1_000, 100);
            for (let reload = 0; reload < 2; reload += 1) {
                await room.reload('a', { openingPeerIds: ['b', 'c'] });
                await room.run(1_800, 100);
                await Promise.all(['b', 'c'].map((peerId) => room.page('a').openEdge(peerId)));
                await room.run(1_900, 100);
            }
            await room.run(4_000, 100);

            const end = room.readReceipts('a', message).find(({ kind }) => kind === 'receipt-exhausted');
            expect(Math.abs(end!.atMs - sentAtMs - 8_000)).toBeLessThan(500);
        });

        it('ends as if there was no reload when the page froze and reloads soon after it woke', async () => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = isSentByA;
            const message = createSavedSend('hello');
            const sentAtMs = Date.now();
            await room.page('a').enqueue(message);
            await room.freeze('a');
            await room.run(6_000, 100);
            await room.wake('a', 'timers');
            await room.run(1_900, 100);
            await room.reload('a');
            await room.run(9_000, 100);

            const end = room.readReceipts('a', message).find(({ kind }) => kind === 'receipt-exhausted');
            expect(Math.abs(end!.atMs - sentAtMs - 12_350)).toBeLessThan(500);
        });

        it.each([
            { frozenMs: 4_500, runsMs: 0 },
            { frozenMs: 4_500, runsMs: 500 },
            { frozenMs: 5_000, runsMs: 1_000 },
            { frozenMs: 3_500, runsMs: 1_500 },
            { frozenMs: 7_000, runsMs: 0 }
        ])('is handed over before its deadline when the page freezes for $frozenMs ms, runs $runsMs ms and reloads, again and again', async (cycle) => {
            expect(await measureHandOverMs(sendingSessionIds, cycle)).toBeLessThan(30_000);
        });

        it('has all its time still when the page reloads again and again before a copy could leave', async () => {
            const room = createSavingRoom(sendingSessionIds);
            await room.reload('a', { openingPeerIds: ['b', 'c'] });
            room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
            const message = createSavedSend('hello');
            await room.page('a').enqueue(message);
            for (const openingPeerIds of [['b', 'c'], ['b', 'c'], []]) {
                await room.run(1_900, 100);
                await room.reload('a', { openingPeerIds });
            }
            const opensAtMs = Date.now();
            await room.run(9_000, 100);

            const end = room.readReceipts('a', message).find(({ kind }) => kind === 'receipt-exhausted');
            expect(end).toMatchObject({ unconfirmedPeerIds: ['d'] });
            expect(Math.abs(end!.atMs - opensAtMs - 8_000)).toBeLessThan(500);
        });

        it('does not count the time without a page, so it still has some when the page comes back late', async () => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
            const message = createSavedSend('hello');
            await room.page('a').enqueue(message);
            await room.run(3_000, 100);

            await room.reload('a', { awayMs: 12_000 });
            const backAtMs = Date.now();
            await room.run(9_000, 100);

            const end = room.readReceipts('a', message).find(({ kind }) => kind === 'receipt-exhausted');
            // Today's receipts have 5 s left. This way the page is known to be away only once the longest wait has passed
            // since it last saved the send.
            expect(end!.atMs - backAtMs).toBeGreaterThan(3_900);
            expect(end!.atMs - backAtMs).toBeLessThan(5_100);
        });

        it('hands the next page the sends with a fallback carrier before any of them goes again', async () => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
            const withFallback = createSavedSend('with');
            await room.page('a').enqueue(withFallback, 'hand-over');
            await room.page('a').enqueue(createSavedSend('without'), 'hold');
            await room.run(1_000, 100);

            const watched: ALMessage[] = [];
            let sentBefore = -1;
            await room.reload('a', {
                watch: (resumed) => {
                    watched.push(...resumed);
                    sentBefore = room.page('a').getSent('b').length;
                }
            });
            await room.run(200);

            expect(watched.map(({ id, targets }) => ({ id, targets }))).toMatchObject([{
                id: withFallback.id,
                targets: { recipientPeerIds: ['b', 'c', 'd', 'e'] }
            }]);
            expect(sentBefore).toBe(0);
        });

        it.each<[string, (room: EdgeRoom, message: ALMessage) => Promise<void> | void, Partial<ALMessage>]>([
            ['everybody confirmed', (room) => {
                room.loses = () => false;
            }, {}],
            ['was cancelled', (room, message) => room.page('a').cancel(message), {}],
            ['was handed over', async (room, message) => await room.page('a').handOver(message.id.msgId), {}],
            ['expired', () => {}, { constraints: { expiresAtMs: Date.parse('2026-01-01T00:00:02Z') } }]
        ])('sends nothing of a message that %s before the reload', async (_end, endSend, change) => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
            const message = createSavedSend('hello', change);
            await room.page('a').enqueue(message);
            await room.run(1_200, 100);
            await endSend(room, message);
            await room.run(2_400, 100);

            const carriedCount = room.carried.length;
            await room.reload('a');
            await room.run(3_000, 100);

            expect(room.carried.slice(carriedCount)).toEqual([]);
        });

        it('stays behind when the storage cannot be read, and the page sends on from memory', async () => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
            await room.page('a').enqueue(createSavedSend('lost'));
            await room.run(1_200, 100);
            room.loses = () => false;
            vi.spyOn(IndexedDbAdmissionBackend.prototype, 'readNamespaceRows').mockRejectedValue(new Error('unreadable'));

            await room.reload('a');
            await room.run(2_000, 100);
            const next = createSavedSend('next');
            const admitted = await room.page('a').enqueue(next);
            await room.run(300, 100);

            expect(admitted.verdict.kind).toBe('admitted');
            expect(room.deliveredIds('d')).toEqual([next.id.msgId]);
        });

        it('goes on as it was last saved after a page that could save nothing more', async () => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
            const message = createSavedSend('hello');
            await room.page('a').enqueue(message);
            await room.run(1_500, 100);
            room.loses = () => false;

            await room.reload('a', { savesLast: false });
            await room.run(3_000, 100);

            expect(room.deliveredIds('d')).toEqual([message.id.msgId]);
        });

        it('sends nothing of a message that was cancelled before the page owned the work, nor after the next reload', async () => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
            const message = createSavedSend('hello');
            await room.page('a').enqueue(message);
            await room.run(1_200, 100);
            const ownership = createTakeableDurableWorkOwnership(false);
            await room.reload('a', { ownership });
            room.page('a').cancel(message);
            room.loses = () => false;
            ownership.take();
            await room.run(1_500, 100);

            await room.reload('a');
            await room.run(3_000, 100);

            expect(room.deliveredIds('d')).toEqual([]);
        });

        it('goes again only from the page that owns the work, as soon as it does', async () => {
            const room = createSavingRoom(sendingSessionIds);
            room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
            const message = createSavedSend('hello');
            await room.page('a').enqueue(message);
            await room.run(1_200, 100);
            room.loses = () => false;
            const ownership = createTakeableDurableWorkOwnership(false);

            await room.reload('a', { ownership });
            await room.run(1_000, 100);
            expect(room.deliveredIds('d')).toEqual([]);

            ownership.take();
            await room.run(3_000, 100);
            expect(room.deliveredIds('d')).toEqual([message.id.msgId]);
        });
    });

    it.each([
        ['that is still open', 1_000],
        ['whose time is over and that no other carrier has yet', 8_300]
    ])('keeps a message of a page that only then owns the work, %s, for the next page', async (_state, ownsAfterMs) => {
        const volatileBudgets = new Map([['a', new ALVolatileSessionBudget(AL_VOLATILE_SESSION_LIMITS)]]);
        const room = new EdgeRoom({ layout: TREE, savedSendsDbName: crypto.randomUUID(), volatileBudgets });
        const ownership = createTakeableDurableWorkOwnership(false);
        await room.reload('a', { ownership });
        await room.run(200, 100);
        room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
        const message = createSavedSend('hello');
        await room.page('a').enqueue(message, 'hand-over');
        await room.run(ownsAfterMs, 100);
        ownership.take();
        await room.run(100);

        const watched: string[] = [];
        await room.reload('a', { watch: (resumed) => watched.push(...resumed.map(({ id }) => id.msgId)) });

        expect(watched).toEqual([message.id.msgId]);
    });

    it.each([
        { frozenMs: 4_500, runsMs: 0 },
        { frozenMs: 7_000, runsMs: 2_000 },
        { frozenMs: 10_000, runsMs: 0 }
    ])(
        'is handed over this way after its 8 s and one freeze that does not count, when the page freezes for $frozenMs ms, runs $runsMs ms and reloads, again and again',
        async (cycle) => {
            expect(await measureHandOverMs(undefined, cycle)).toBeLessThan(8_000 + 2 * cycle.frozenMs + 500);
        }
    );

    it('reaches this way who misses it, over RTC alone, when the page was away for 30 s and its links take 3 s', async () => {
        const room = createSavingRoom(undefined);
        room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
        const message = createSavedSend('hello', { constraints: { expiresAtMs: Date.now() + 120_000 } });
        await room.page('a').enqueue(message);
        await room.run(3_000, 100);
        room.loses = () => false;

        await room.reload('a', { awayMs: 30_000, openingPeerIds: ['b', 'c'] });
        await room.run(3_000, 100);
        await Promise.all(['b', 'c'].map((peerId) => room.page('a').openEdge(peerId)));
        await room.run(9_000, 100);

        expect(room.readEnds('a', message)).toEqual(['acknowledged']);
        expect(room.deliveredIds('d')).toEqual([message.id.msgId]);
    });

    it('is handed over this way in time when no copy left before the reload and no link comes back', async () => {
        const room = createSavingRoom(undefined);
        for (const peerId of ['b', 'c']) {
            vi.spyOn(room.page('a').readLane(peerId), 'sendJson').mockReturnValue({ status: 'dropped', bufferedAmount: 50_000_000, reason: 'overflow' });
        }
        const message = createSavedSend('hello');
        const sentAtMs = Date.now();
        await room.page('a').enqueue(message, 'hand-over');
        await room.run(1_500, 100);

        await room.reload('a', { openingPeerIds: ['b', 'c'] });
        await room.run(12_000, 100);

        const end = room.readReceipts('a', message).find(({ kind }) => kind === 'receipt-exhausted');
        expect(end!.atMs - sentAtMs).toBeLessThan(11_000);
    });

    it('keeps no row of a message that expired while the page was there', async () => {
        const remove = vi.spyOn(EdgeSavedSends.prototype, 'remove');
        const room = createSavingRoom(undefined);
        room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
        const message = createSavedSend('hello', { constraints: { expiresAtMs: Date.now() + 2_000 } });
        await room.page('a').enqueue(message);
        await room.run(2_200, 100);

        expect(remove.mock.calls).toEqual([[message.id.msgId]]);
    });

    it('states a row that it cannot read, leaves it, and goes on with every other', async () => {
        const room = createSavingRoom(undefined);
        room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
        const [unreadable, readable] = [createSavedSend('unreadable'), createSavedSend('readable')];
        await room.page('a').enqueue(unreadable);
        await room.page('a').enqueue(readable);
        await room.run(1_200, 100);
        room.loses = () => false;
        corruptSavedRow(unreadable);

        await room.reload('a');
        await room.run(2_000, 100);

        expect(room.deliveredIds('d')).toEqual([readable.id.msgId]);
        expect(room.page('a').outboundDiagnostics.filter(({ kind }) => kind === 'resumed-send-refused')).toMatchObject([
            { key: expect.stringContaining(unreadable.id.msgId), reason: expect.stringContaining('invalid') }
        ]);
    });

    it.each([
        ['on', true, false],
        ['off', false, true]
    ])('goes on after the reload of a page that had the setting %s, when the next page has it the other way', async (_name, before, after) => {
        const room = createSavingRoom(before ? undefined : []);
        room.loses = (frame) => frame.toPeerId === 'd' && isSentByA(frame);
        const message = createSavedSend('hello');
        await room.page('a').enqueue(message);
        await room.run(1_200, 100);
        room.loses = () => false;

        await room.reload('a', { sends: after });
        await room.run(3_000, 100);
        const next = createSavedSend('next');
        await room.page('a').enqueue(next);
        await room.run(200);

        expect(Object.keys(TREE).map((id) => room.deliveredIds(id))).toEqual([
            [],
            ...['b', 'c', 'd', 'e'].map(() => [message.id.msgId, next.id.msgId])
        ]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ kind: 'acknowledgement', complete: true });
    });
});
