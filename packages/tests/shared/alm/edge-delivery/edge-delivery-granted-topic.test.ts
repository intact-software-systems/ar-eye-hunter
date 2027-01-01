import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALEdgeCopy } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { ORIGIN_ROOM } from '../../multicast/rtc-origin-overlay-fixture.ts';
import {
    createPublicationRoomSnapshot,
    PUBLICATION_TOPIC_ID,
    PUBLISH_AND_SUBSCRIBE,
    PUBLISH_ONLY,
    SUBSCRIBE_ONLY
} from '../../multicast/rtc-publication-proof-fixtures.ts';
import { ROOM_PUBLICATION_KEY } from '../../signature/publication-crypto-fixtures.ts';
import { createRoomSend, EdgeRoom } from './edge-delivery-room-fixture.ts';

/** `a` reaches `d` and `e` over the relay `b` alone. */
const TREE = { a: ['b', 'c'], b: ['a', 'd', 'e'], c: ['a'], d: ['b'], e: ['b'] };
const SESSION_IDS = Object.keys(TREE);

const BOTH_SETTINGS = [
    ['on', undefined],
    ['off', []]
] as const;

type Grants = Readonly<Record<string, GroupPublicationTopicPermissions>>;

/** `a` publishes, and everybody may subscribe. */
const GRANTS: Grants = { a: PUBLISH_AND_SUBSCRIBE, b: SUBSCRIBE_ONLY, c: SUBSCRIBE_ONLY, d: SUBSCRIBE_ONLY, e: SUBSCRIBE_ONLY };

function createGrantedSnapshot(grants: Grants): GroupSnapshot {
    const keys = Object.fromEntries(SESSION_IDS.map((sessionId) => [sessionId, ROOM_PUBLICATION_KEY]));
    return createPublicationRoomSnapshot({ sessionIds: SESSION_IDS, snapshotVersion: 4, keys, grants });
}

function createPublication(text: string, change: Partial<ALMessage> = {}): ALMessage {
    const send = createRoomSend('a', text);
    return { ...send, route: { ...send.route, topicId: PUBLICATION_TOPIC_ID }, ...change };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

/** A copy asks for no receipt, so a tab that has not subscribed could not say so and would count as having the message. */
describe.each(BOTH_SETTINGS)('a receipted send on a granted topic, which goes today\'s way with the setting %s', (_setting, sendingSessionIds) => {
    function createGrantedRoom(subscribedSessionIds: readonly string[], grants = GRANTS): EdgeRoom {
        return new EdgeRoom({ layout: TREE, sendingSessionIds, snapshot: createGrantedSnapshot(grants), subscribedSessionIds });
    }

    it('reaches everybody who subscribed', async () => {
        const room = createGrantedRoom(SESSION_IDS);
        const message = createPublication('feed');
        const admitted = await room.page('a').enqueue(message, 'hand-over');
        await room.run(300);

        expect(admitted.verdict.kind).toBe('admitted');
        expect(room.carried.some(({ message: frame }) => isALEdgeCopy(frame))).toBe(false);
        expect(SESSION_IDS.map((sessionId) => room.deliveredIds(sessionId).length)).toEqual([0, 1, 1, 1, 1]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true, confirmedRecipientPeerIds: ['b', 'c', 'd', 'e'] });
    });

    it.each(['b', 'd'])('counts a player (%s) whose tab has not subscribed outside the audience, and never as having it', async (player) => {
        const room = createGrantedRoom(SESSION_IDS.filter((sessionId) => sessionId !== player));
        const message = createPublication('feed');
        await room.page('a').enqueue(message, 'hand-over');
        await room.run(400);
        const carriedCount = room.carried.length;
        await room.run(9_000, 100);

        expect(room.deliveredIds(player)).toEqual([]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({
            kind: 'acknowledgement',
            complete: true,
            expectedRecipientPeerIds: ['b', 'c', 'd', 'e'],
            confirmedRecipientPeerIds: ['b', 'c', 'd', 'e'].filter((sessionId) => sessionId !== player),
            unconfirmedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [player]
        });
        expect(room.carried.length, 'nothing goes again').toBe(carriedCount);
    });

    it('stays open until its time is over when nobody subscribed', async () => {
        const room = createGrantedRoom(['a']);
        const message = createPublication('feed');
        await room.page('a').enqueue(message, 'hand-over');
        await room.run(9_000, 100);

        expect(room.readReceipts('a', message).at(-1)).toMatchObject({
            kind: 'receipt-exhausted',
            confirmedPeerIds: [],
            unconfirmedPeerIds: [],
            outsideAudiencePeerIds: ['b', 'c', 'd', 'e']
        });
    });

    it('goes again to the one player who missed it', async () => {
        const room = createGrantedRoom(SESSION_IDS);
        let lost = 0;
        room.loses = ({ toPeerId }) => toPeerId === 'd' && (lost += 1) === 1;
        const message = createPublication('feed');
        await room.page('a').enqueue(message);
        await room.run(4_000, 100);

        expect(room.deliveredIds('d')).toEqual([message.id.msgId]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true });
    });

    it('leaves a player without the grant out of the audience', async () => {
        const room = createGrantedRoom(SESSION_IDS, { ...GRANTS, d: PUBLISH_ONLY });
        const message = createPublication('feed');
        await room.page('a').enqueue(message);
        await room.run(300);

        expect(room.deliveredIds('d')).toEqual([]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true, expectedRecipientPeerIds: ['b', 'c', 'e'] });
    });

    it('goes to one player as a message to that player alone', async () => {
        const room = createGrantedRoom(SESSION_IDS);
        const message = createPublication('feed', { targets: { mode: 'unicast', toPeerId: 'd', groupRef: ORIGIN_ROOM } });
        await room.page('a').enqueue(message, 'hand-over');
        await room.run(300);

        expect(SESSION_IDS.map((sessionId) => room.deliveredIds(sessionId).length)).toEqual([0, 0, 0, 1, 0]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true, expectedRecipientPeerIds: ['d'] });
    });

    it('is refused when it names only whom it leaves out', async () => {
        const room = createGrantedRoom(SESSION_IDS);
        const message = createPublication('feed', { targets: { mode: 'broadcast', scope: 'room', groupRef: ORIGIN_ROOM, exceptPeerIds: ['d'] } });
        const refused = await room.page('a').enqueue(message, 'hand-over');

        expect(refused.verdict).toMatchObject({ kind: 'refused', reason: 'unsupported' });
    });
});

describe('a receipted send of a page that connected before its topic was granted, and sends it as on an open topic', () => {
    function createLateGrantRoom(subscribedSessionIds: readonly string[]): EdgeRoom {
        return new EdgeRoom({ layout: TREE, snapshot: createGrantedSnapshot(GRANTS), subscribedSessionIds, connectedBeforeGrantSessionIds: ['a'] });
    }

    it('reaches and counts everybody who subscribed', async () => {
        const room = createLateGrantRoom(SESSION_IDS);
        const message = createPublication('feed');
        await room.page('a').enqueue(message);
        await room.run(300);

        expect(room.carried.some(({ message: frame }) => isALEdgeCopy(frame))).toBe(true);
        expect(SESSION_IDS.map((sessionId) => room.deliveredIds(sessionId).length)).toEqual([0, 1, 1, 1, 1]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true });
    });

    it.each(['b', 'd'])('never counts a player (%s) whose application did not get it as having it', async (player) => {
        const room = createLateGrantRoom(SESSION_IDS.filter((sessionId) => sessionId !== player));
        const message = createPublication('feed');
        await room.page('a').enqueue(message);
        await room.run(9_000, 100);

        expect(room.deliveredIds(player)).toEqual([]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ kind: 'receipt-exhausted', unconfirmedPeerIds: [player] });
    });
});
