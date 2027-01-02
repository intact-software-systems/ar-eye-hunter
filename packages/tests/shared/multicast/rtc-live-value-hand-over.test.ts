import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isRallarServerWsGrantedTopic } from '@shared/api/ws-topic-policy/is-rallar-server-ws-granted-topic.ts';

import { ROOM_PUBLICATION_CRYPTO, ROOM_PUBLICATION_KEY } from '../signature/publication-crypto-fixtures.ts';
import {
    createFrozenGrantedMulticast,
    createPublicationRoomSnapshot,
    PUBLICATION_TOPIC_ID,
    PUBLISH_ONLY,
    signPublication,
    SUBSCRIBE_ONLY,
    type PublicationRoomInput
} from './rtc-publication-proof-fixtures.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';
import { createRtcTopicSubscriptionsFixture } from './rtc-topic-subscription-reader-fixtures.ts';

const START_MS = Date.parse('2026-01-01T00:00:00Z');
const TOPIC_GRANTED_BY_NAME = 'room.granted.poses';

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: START_MS });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('a live value that arrives over RTC', () => {
    it('reaches its listeners and the next page while the listener of another message never settles', async () => {
        const page = openRelayingPage(async (message) => {
            if (readText(message) === 'chat') {
                await untilTestEnds();
            }
        });
        await page.arrive(await sign(createChat('chat')), 'a');
        await vi.waitFor(() => expect(page.delivered.map(readText)).toEqual(['chat']));

        await page.arrive(await sign(createValue(1)), 'a');

        await vi.waitFor(() => expect(page.delivered.map(readText)).toEqual(['chat', '1']));
        await vi.waitFor(() => expect(page.getSent('b').map(readText)).toEqual(['1']));
    });

    it('reaches a listener that is not done with the one before it', async () => {
        const page = openRelayingPage(untilTestEnds);

        for (const n of [1, 2, 3]) {
            await page.arrive(await sign(createValue(n)), 'a');
        }

        await vi.waitFor(() => expect(page.delivered.map(readText)).toEqual(['1', '2', '3']));
    });

    it('waits for the listeners registered in one turn, also for one that stops at its first value', async () => {
        const logged: string[] = [];
        vi.spyOn(console, 'error').mockImplementation((entry) => void logged.push(String(entry)));
        const heard: string[] = [];
        const page = openRelayingPage(async () => {});
        page.service.removeInboxMessageCallback('*');
        const subscribe = (id: string, listen: (text: string) => void): () => boolean => {
            page.service.onInboxMessageDo(id, { onMessage: async (message) => listen(readText(message)) });
            return () => page.service.removeInboxMessageCallback(id);
        };
        await page.arrive(await sign(createValue(1)), 'a');
        await vi.waitFor(() => expect(page.getSent('b').map(readText)).toEqual(['1']));

        const unsubscribe = subscribe('room.granted-feed.v1', (text) => {
            heard.push(`first ${text}`);
            unsubscribe();
        });
        subscribe('*', (text) => void heard.push(`second ${text}`));
        await vi.waitFor(() => expect(heard).not.toEqual([]));
        await page.arrive(await sign(createValue(2)), 'a');

        await vi.waitFor(() => expect(heard).toEqual(['first 1', 'second 1', 'second 2']));
        expect(logged).toEqual([]);
    });

    it('is heard although a newer one came before it that its sender did not sign', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const page = openRelayingPage(async () => {});

        await page.arrive(createValue(2), 'a');
        await page.arrive(await sign(createValue(1)), 'a');

        await vi.waitFor(() => expect(page.delivered.map(readText)).toEqual(['1']));
        expect(page.diagnostics.flatMap((event) => event.kind === 'admission-outcome' ? [event.outcome] : [])).toEqual(['unauthorized', 'committed']);
    });

    it.each<{ grants: PublicationRoomInput['grants']; heard: readonly string[]; passedOn: readonly string[]; }>([
        { grants: { a: PUBLISH_ONLY, self: SUBSCRIBE_ONLY }, heard: ['1'], passedOn: ['1'] },
        { grants: { a: PUBLISH_ONLY }, heard: [], passedOn: ['1'] },
        { grants: { self: SUBSCRIBE_ONLY }, heard: [], passedOn: [] }
    ])('on a topic granted by its name alone answers to its rights: $grants', async ({ grants, heard, passedOn }) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const page = openRelayingPage(async () => {}, grants);
        const value = createValue(1);

        await page.arrive(await sign({ ...value, route: { ...value.route, topicId: TOPIC_GRANTED_BY_NAME } }), 'a');
        await page.arrive(await sign(createChat('chat')), 'a');

        await vi.waitFor(() => expect(page.delivered.map(readText)).toEqual([...heard, 'chat']));
        await vi.waitFor(() => expect(page.getSent('b').map(readText)).toEqual([...passedOn, 'chat']));
    });
});

describe('a live value a page sends over RTC', () => {
    it('is in its neighbours\' channels when its send answers', async () => {
        const page = openRelayingPage(async () => {});
        const { targets, ...value } = createValue(1, 'self');

        await page.enqueue({ ...value, targets: { mode: 'multicast', groupRef: targets!.groupRef! } });

        expect(['a', 'b'].map((peerId) => page.getSent(peerId).map(readText))).toEqual([['1'], ['1']]);
    });

    it('takes no lane when another page sent it', async () => {
        const page = openRelayingPage(async () => {});
        const value = await sign(createValue(1));

        await page.arrive(value, 'a');

        await vi.waitFor(() => expect(page.getSent('b').map(readText)).toEqual(['1']));
        expect(await page.readOutboundMessage(value.id.msgId)).toBeUndefined();
    });
});

/** `self` between `a`, which its copies come from, and `b`, which it passes them on to; `grants` are the room's, on the topic granted by its name. */
function openRelayingPage(
    listen: (message: ALMessage) => Promise<void>,
    grants: PublicationRoomInput['grants'] = {}
): RtcRelayOverlayFixture {
    const snapshot = createPublicationRoomSnapshot({
        sessionIds: ['a', 'b', 'self'],
        snapshotVersion: 1,
        keys: { a: ROOM_PUBLICATION_KEY, self: ROOM_PUBLICATION_KEY },
        grants
    });
    return createRtcRelayOverlayFixture({
        selfPeerId: 'self',
        snapshot: {
            ...snapshot,
            publicationGrants: snapshot.publicationGrants.map((grant) => ({
                ...grant,
                topics: { [TOPIC_GRANTED_BY_NAME]: grant.topics[PUBLICATION_TOPIC_ID]! }
            }))
        },
        neighbourPeerIds: ['a', 'b'],
        grantedTopics: { isGrantedTopic: (_groupRef, topicId) => isRallarServerWsGrantedTopic([], topicId) },
        topicSubscriptions: createRtcTopicSubscriptionsFixture([TOPIC_GRANTED_BY_NAME]),
        listen
    });
}

function createChat(text: string): ALMessage {
    return createFrozenGrantedMulticast({ senderId: 'a', resourceId: text, recipientPeerIds: ['self'], snapshotVersion: 1, text });
}

/** Value `n` of one stream, which lives a second and is `n` milliseconds newer than value 0. */
function createValue(n: number, senderId = 'a'): ALMessage {
    const value = createFrozenGrantedMulticast({
        senderId,
        resourceId: `value-${n}`,
        recipientPeerIds: ['self', 'b'],
        snapshotVersion: 1,
        text: `${n}`
    });
    return {
        ...value,
        id: { ...value.id, ts: START_MS + n },
        audit: undefined,
        constraints: { expiresAtMs: START_MS + n + 1_000 },
        qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'pose' } } }
    };
}

function sign(message: ALMessage): Promise<ALMessage> {
    return signPublication(ROOM_PUBLICATION_CRYPTO, message);
}

function readText(message: ALMessage): string {
    return JSON.parse(message.payload.resource).text;
}

/** As a listener that never settles; its rejection lets the page close. */
function untilTestEnds(): Promise<void> {
    return new Promise((_, reject) => onTestFinished(() => reject(new Error('The case ended'))));
}
