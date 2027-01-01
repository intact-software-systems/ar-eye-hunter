import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage, ALTargets } from '@shared/al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { isALEdgeConfirmation, isALEdgeCopy } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { decodeEdgeStatements } from '@shared/alm/edge-delivery/edge-delivery-frames.ts';

import { createOriginSnapshot, ORIGIN_PRINCIPAL_REF, ORIGIN_ROOM, toOriginDirectedSnapshot } from '../../multicast/rtc-origin-overlay-fixture.ts';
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

    it('shows a gap neither to the whole room nor to either of two leaders in turn', async () => {
        const room = createLedRoom('d');
        room.linkDelayMs = 50;
        for (const leaderSessionId of ['d', 'e', 'd', 'e']) {
            room.page('a').acceptSnapshot(toSnapshotLedBy(leaderSessionId));
            await room.page('a').enqueue(createRoomSend('a', `shot for ${leaderSessionId}`, 'group-leader'));
            await room.page('a').enqueue(createRoomSend('a', 'hello'));
        }
        await room.run(600, 50);

        expect(['d', 'e'].map((sessionId) => room.deliveredIds(sessionId).length)).toEqual([6, 6]);

        const asks = room.carried.filter(({ message }) => isALEdgeConfirmation(message))
            .flatMap(({ message }) => decodeEdgeStatements(message, 'a')).filter(({ asksThrough }) => asksThrough !== undefined);
        expect(asks).toEqual([]);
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

type RoomTargets = Extract<ALTargets, { mode: 'broadcast'; }>;
const WHOLE_ROOM: RoomTargets = { mode: 'broadcast', scope: 'room', groupRef: ORIGIN_ROOM };

describe.each(BOTH_WAYS)('the audience of a room send, over %s', (way, sendingSessionIds) => {
    it.each<[string, ALTargets | undefined, readonly string[]]>([
        ['the room', undefined, ['b', 'c', 'd', 'e']],
        ['the room as a broadcast', WHOLE_ROOM, ['b', 'c', 'd', 'e']],
        ['a list', { ...WHOLE_ROOM, recipientPeerIds: ['c', 'd'] }, ['c', 'd']],
        ['all but some', { ...WHOLE_ROOM, exceptPeerIds: ['b', 'd'] }, ['c', 'e']],
        ['one principal', { ...WHOLE_ROOM, scope: 'principal', principalRef: { ...ORIGIN_PRINCIPAL_REF, principalId: 'd' } }, ['d']]
    ])('is %s, and nobody else gets the message', async (_name, targets, audience) => {
        const room = new EdgeRoom({ layout: TREE, sendingSessionIds });
        const send = createRoomSend('a', 'hello');
        const message: ALMessage = targets === undefined ? send : { ...send, targets };
        await room.page('a').enqueue(message, 'hand-over');
        await room.run(300);

        expect(isSentThisWay(room)).toBe(way === 'this way');
        expect(Object.keys(TREE).filter((sessionId) => room.deliveredIds(sessionId).length > 0)).toEqual(audience);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({
            mode: 'receiver',
            expectedRecipientPeerIds: audience,
            confirmedRecipientPeerIds: audience,
            complete: true
        });
    });

    it.each<[string, readonly string[], ALTargets]>([
        ['a page alone in its room', ['a'], WHOLE_ROOM],
        ['a page that leaves everybody else out', Object.keys(TREE), { ...WHOLE_ROOM, exceptPeerIds: ['b', 'c', 'd', 'e'] }]
    ])('is nobody for %s, which ends at once as a receipt of nobody', async (_name, sessionIds, targets) => {
        const room = new EdgeRoom({ layout: TREE, sendingSessionIds, snapshot: createOriginSnapshot(sessionIds, 4) });
        const message: ALMessage = { ...createRoomSend('a', 'hello'), targets };
        const admitted = await room.page('a').enqueue(message, 'hand-over');
        await room.run(200);

        expect(admitted.verdict.kind).toBe('admitted');
        expect(room.carried).toEqual([]);
        expect(room.readReceipts('a', message)).toMatchObject([{ mode: 'receiver', expectedRecipientPeerIds: [], complete: true }]);
    });
});

/**
 * Their receipts or their order are about the relays by meaning, or about one owner or one latest value. Or their policy
 * says something of the relays that the two ends would not keep, or their payload leaves no room for a copy's stamp.
 */
describe.each<[string, (send: ALMessage) => ALMessage]>([
    ['a receipt of each hop', (send) => ({ ...send, qos: { ack: { algo: 'hop' } } })],
    ['a receipt of each subtree', (send) => ({ ...send, qos: { ack: { algo: 'subtree' } } })],
    ['an order that the relays keep', (send) => ({ ...send, ordering: { orderingKey: 'moves', epoch: 1, seq: 1 } })],
    ['one owner', (send) => ({ ...send, delivery: { reliability: 'at-least-once', ack: 'receiver', ownership: 'exclusive' } })],
    ['a latest value', (send) => ({ ...send, qos: { supersedence: { algo: 'latest-wins' } } })],
    ['a limit on how many a page passes it on to', (send) => ({ ...send, qos: { fanout: { algo: 'limit', opts: { limit: 1 } } } })],
    ['no resend', (send) => ({ ...send, qos: { retry: { algo: 'none' } } })],
    ['no more than one attempt', (send) => ({ ...send, qos: { retry: { algo: 'exp-backoff', opts: { maxAttempts: 0 } } } })],
    ['best-effort delivery, which has no resend', (send) => ({ ...send, delivery: { reliability: 'best-effort', ack: 'receiver' } })],
    ['a queue in the browser\'s store', (send) => ({ ...send, qos: { durability: { algo: 'local-outbox' } } })],
    ['a payload of almost the largest size', (send) => ({
        ...send,
        payload: { ...send.payload, resource: JSON.stringify('x'.repeat(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes - 1_000)) }
    })],
    ['one player as its target', (send) => ({ ...send, targets: { mode: 'unicast', toPeerId: 'c', groupRef: ORIGIN_ROOM } })]
])('a room send with %s', (_mode, toMessage) => {
    /** What its sender and its players saw of the message, by the wall clock of the room and without its id. */
    async function readOutcome(sendingSessionIds: readonly string[] | undefined, misses: (toPeerId: string) => boolean) {
        vi.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
        const room = new EdgeRoom({ layout: TREE, sendingSessionIds });
        room.loses = ({ toPeerId }) => misses(toPeerId);
        const message = toMessage(createRoomSend('a', 'hello'));
        const { verdict, trackedReceiptAlgo } = await room.page('a').enqueue(message, 'hand-over');
        await room.run(9_000, 100);
        return {
            isSentThisWay: isSentThisWay(room),
            verdict,
            trackedReceiptAlgo,
            copies: Object.keys(TREE).map((sessionId) => room.deliveredIds(sessionId).length),
            receipts: room.readReceipts('a', message).map(({ msgId: _msgId, traceId: _traceId, atMs: _atMs, ...receipt }) => receipt)
        };
    }

    it.each<[string, (toPeerId: string) => boolean]>([
        ['everybody gets it', () => false],
        ['one player misses it', (toPeerId) => toPeerId === 'd']
    ])('goes and ends with the setting on as with it off when %s', async (_name, misses) => {
        const on = await readOutcome(undefined, misses);

        expect(on.isSentThisWay).toBe(false);
        expect(on).toEqual(await readOutcome([], misses));
    });
});
