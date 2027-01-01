import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALEdgeCopy } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';

import { createOriginSnapshot, ORIGIN_ROOM, toOriginDirectedSnapshot } from '../../multicast/rtc-origin-overlay-fixture.ts';
import { createRoomSend, EdgeRoom, type EdgeRoomInput } from './edge-delivery-room-fixture.ts';

/** `a` reaches `d` and `e` over the relay `b` alone. */
const TREE = { a: ['b', 'c'], b: ['a', 'd', 'e'], c: ['a'], d: ['b'], e: ['b'] };

const BOTH_WAYS = [
    ['this way', undefined],
    ['today\'s way', []]
] as const;

function toSnapshotLedBy(leaderSessionId: string) {
    return toOriginDirectedSnapshot(createOriginSnapshot(Object.keys(TREE), 4), leaderSessionId, Date.now());
}

function isSentThisWay(room: EdgeRoom): boolean {
    return room.carried.some(({ message }) => isALEdgeCopy(message));
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe.each(BOTH_WAYS)('a send to the leader of the room, over %s', (way, sendingSessionIds) => {
    function createLedRoom(leaderSessionId: string, input: Partial<EdgeRoomInput> = {}): EdgeRoom {
        return new EdgeRoom({ layout: TREE, sendingSessionIds, snapshot: toSnapshotLedBy(leaderSessionId), ...input });
    }

    it('reaches the leader alone, whose confirmation ends it as a leader receipt', async () => {
        const room = createLedRoom('d');
        const message = createRoomSend('a', 'shot', 'group-leader');
        const admitted = await room.page('a').enqueue(message, 'hand-over');
        await room.run(300);

        expect(admitted).toMatchObject({ verdict: { kind: 'admitted' }, trackedReceiptAlgo: 'leader' });
        expect(isSentThisWay(room)).toBe(way === 'this way');
        expect(Object.keys(TREE).filter((sessionId) => room.deliveredIds(sessionId).length > 0)).toEqual(['d']);
        expect(room.page('d').delivered).toMatchObject([{ id: { msgId: message.id.msgId }, delivery: { ack: 'group-leader' } }]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({
            kind: 'acknowledgement',
            mode: 'leader',
            expectedRecipientPeerIds: ['d'],
            confirmedRecipientPeerIds: ['d'],
            complete: true
        });
    });

    it('goes again to the one who led the room when it was sent, and not to the next leader', async () => {
        const room = createLedRoom('d');
        room.loses = ({ toPeerId }) => toPeerId === 'd';
        const message = createRoomSend('a', 'shot', 'group-leader');
        await room.page('a').enqueue(message);
        await room.run(200);
        room.pages.forEach((page) => page.acceptSnapshot(toSnapshotLedBy('e')));
        room.loses = () => false;
        await room.run(4_000, 100);

        expect(room.deliveredIds('d')).toEqual([message.id.msgId]);
        expect(room.deliveredIds('e')).toEqual([]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ mode: 'leader', complete: true });
    });

    it('ends as a leader receipt that names the leader when nobody confirms', async () => {
        const room = createLedRoom('d');
        room.loses = ({ toPeerId }) => toPeerId === 'd';
        const message = createRoomSend('a', 'shot', 'group-leader');
        await room.page('a').enqueue(message, 'hand-over');
        await room.run(8_500, 100);

        expect(room.readReceipts('a', message)).toMatchObject([
            { kind: 'receipt-exhausted', mode: 'leader', confirmedPeerIds: [], unconfirmedPeerIds: ['d'] }
        ]);
    });

    it.each<[string, () => Partial<EdgeRoomInput>, readonly string[] | undefined]>([
        ['the room has no leader', () => ({ snapshot: undefined }), undefined],
        ['the sender leads the room', () => ({ snapshot: toSnapshotLedBy('a') }), undefined],
        ['the list it names leaves the leader out', () => ({}), ['b', 'c']]
    ])('is refused and goes to nobody when %s', async (_name, toInput, recipientPeerIds) => {
        const room = createLedRoom('d', toInput());
        const send = createRoomSend('a', 'shot', 'group-leader');
        const message: ALMessage = recipientPeerIds === undefined
            ? send
            : { ...send, targets: { mode: 'broadcast', scope: 'room', groupRef: ORIGIN_ROOM, recipientPeerIds } };
        const refused = await room.page('a').enqueue(message, 'hand-over');
        await room.run(200);

        expect(refused).toMatchObject({ verdict: { kind: 'refused', reason: 'no-leader' }, trackedReceiptAlgo: 'none' });
        expect(room.carried).toEqual([]);
    });
});
