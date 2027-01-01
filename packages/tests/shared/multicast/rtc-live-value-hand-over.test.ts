import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { WebRtcRxStreamerService } from '@shared/services/web-rtc-rx-streamer-service.ts';

import { ROOM_PUBLICATION_CRYPTO, ROOM_PUBLICATION_KEY } from '../signature/publication-crypto-fixtures.ts';
import { createFrozenGrantedMulticast, createPublicationRoomSnapshot, signPublication } from './rtc-publication-proof-fixtures.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

const START_MS = Date.parse('2026-01-01T00:00:00Z');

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

    it('waits for the listener of its type', async () => {
        const heard: string[] = [];
        const page = openRelayingPage(async () => {});
        page.service.removeInboxMessageCallback(WebRtcRxStreamerService.ALL_IN);
        await page.arrive(await sign(createValue(1)), 'a');
        await vi.waitFor(() => expect(page.getSent('b').map(readText)).toEqual(['1']));

        page.service.onInboxMessageDo('room.granted-feed.v1', { onMessage: async (message) => void heard.push(readText(message)) });

        expect(heard).toEqual(['1']);
    });

    it('is heard although a newer one came before it that its sender did not sign', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const page = openRelayingPage(async () => {});

        await page.arrive(createValue(2), 'a');
        await page.arrive(await sign(createValue(1)), 'a');

        await vi.waitFor(() => expect(page.delivered.map(readText)).toEqual(['1']));
        expect(page.diagnostics.flatMap((event) => event.kind === 'admission-outcome' ? [event.outcome] : [])).toEqual(['unauthorized', 'committed']);
    });
});

/** `self` between `a`, which its copies come from, and `b`, which it passes them on to. */
function openRelayingPage(listen: (message: ALMessage) => Promise<void>): RtcRelayOverlayFixture {
    return createRtcRelayOverlayFixture({
        selfPeerId: 'self',
        snapshot: createPublicationRoomSnapshot({
            sessionIds: ['a', 'b', 'self'],
            snapshotVersion: 1,
            keys: { a: ROOM_PUBLICATION_KEY },
            grants: {}
        }),
        neighbourPeerIds: ['a', 'b'],
        listen
    });
}

function createChat(text: string): ALMessage {
    return createFrozenGrantedMulticast({ senderId: 'a', resourceId: text, recipientPeerIds: ['self'], snapshotVersion: 1, text });
}

/** Value `n` of one stream, which lives a second and is `n` milliseconds newer than value 0. */
function createValue(n: number): ALMessage {
    const value = createFrozenGrantedMulticast({
        senderId: 'a',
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
