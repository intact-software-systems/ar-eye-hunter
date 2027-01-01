import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { EDGE_DELIVERY_DEFAULT_POLICY, type EdgeDeliveryPolicy } from '@shared/alm/edge-delivery/edge-delivery-policy.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';

import { advanceUntil } from '../../shared/advance-until.ts';
import { createRoomSend, EdgeRoom } from '../../shared/alm/edge-delivery/edge-delivery-room-fixture.ts';
import { ORIGIN_ROOM } from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { settlePendingWebCrypto } from '../../shared/pending-web-crypto.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { createLayout, createRoom, HELD, ORIGIN_AT_PAGE, REPLACED_LAYOUT_OVERLAP_MS } from '../state-read/rtc-frame-between-layouts-fixture.ts';
import { openConnectedRtcPage, type ConnectedRtcPage } from './connected-rtc-page-fixture.ts';

const LONG_HOLD: EdgeDeliveryPolicy = {
    ...EDGE_DELIVERY_DEFAULT_POLICY,
    receiver: { ...EDGE_DELIVERY_DEFAULT_POLICY.receiver, confirmationHoldMs: 2_000 }
};

describe('the end of a browser connection', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it.each(
        [
            ['one link', ['a']],
            ['two links', ['a', 'd']]
        ]
    )('confirms what the page with %s holds before any link closes, with no timer', async (_links, openPeerIds) => {
        const { page, readConfirmed } = await openPageOwingSecond(openPeerIds);

        const ended = page.end();
        await runWithoutTimers();

        expect(await readConfirmed()).toEqual([true, true]);
        await ended;
        expect(openPeerIds.filter((peerId) => page.isLinkOpen(peerId))).toEqual([]);
    });

    it('confirms before any link closes what still waited for its signature when the end came', async () => {
        const { page, receive, readConfirmed } = await openPageBesideSender(['a']);
        const signing = Promise.withResolvers<void>();
        const sign = ROOM_PUBLICATION_CRYPTO.subtle.sign.bind(ROOM_PUBLICATION_CRYPTO.subtle);
        vi.spyOn(ROOM_PUBLICATION_CRYPTO.subtle, 'sign').mockImplementation(async (...input) => {
            await signing.promise;
            return await sign(...input);
        });
        await receive(0);

        const ended = page.end();
        signing.resolve();
        await runWithoutTimers();

        expect(await readConfirmed()).toEqual([true, false]);
        await ended;
    });

    it('closes every link at once while the page owes no confirmation', async () => {
        const page = await openPage(['a', 'd']);

        const ended = page.end();

        expect(['a', 'd'].filter((peerId) => page.isLinkOpen(peerId))).toEqual([]);
        await ended;
    });

    it('waits for no channel that is full, as no second try fits in the time', async () => {
        const { page, readConfirmed } = await openPageOwingSecond(['a', 'd']);
        page.fillLink('a');

        const ended = page.end();
        await runWithoutTimers();

        expect(['a', 'd'].filter((peerId) => page.isLinkOpen(peerId))).toEqual([]);
        await ended;
        expect(await readConfirmed()).toEqual([true, false]);
    });

    it('closes every link after 100 ms when a confirmation does not leave', async () => {
        const { page, readConfirmed } = await openPageOwingSecond(['a', 'd']);
        const signature = Promise.withResolvers<ArrayBuffer>();
        vi.spyOn(ROOM_PUBLICATION_CRYPTO.subtle, 'sign').mockReturnValue(signature.promise);

        const ended = page.end();
        await runWithoutTimers();
        await vi.advanceTimersByTimeAsync(99);
        expect(['a', 'd'].filter((peerId) => page.isLinkOpen(peerId))).toEqual(['a', 'd']);
        await vi.advanceTimersByTimeAsync(1);

        expect(['a', 'd'].filter((peerId) => page.isLinkOpen(peerId))).toEqual([]);
        signature.resolve(new ArrayBuffer(64));
        await ended;
        expect(await readConfirmed()).toEqual([true, false]);
    });
});

async function openPage(openPeerIds: readonly string[]): Promise<ConnectedRtcPage> {
    const layout = createLayout(HELD, ORIGIN_AT_PAGE);
    return await openConnectedRtcPage({
        sessionId: 'y',
        room: { snapshot: createRoom(HELD, HELD), planned: layout, accepted: layout, isLayoutReadable: true, roomReadAnswered: Promise.resolve() },
        openPeerIds,
        replacedLayoutOverlapMs: REPLACED_LAYOUT_OVERLAP_MS,
        typeId: 'chat.v1',
        edgeDelivery: LONG_HOLD
    });
}

/** A page that has two messages of its neighbour `a`, confirmed the first and holds the confirmation of the second. */
async function openPageOwingSecond(openPeerIds: readonly string[]) {
    const opened = await openPageBesideSender(openPeerIds);
    await opened.receive(0);
    await advanceUntil(() => opened.page.readSent('a').length === 1, 5);
    await opened.receive(1);
    expect(opened.page.readSent('a')).toHaveLength(1);
    return opened;
}

/** A page and its neighbour `a`, which sent it two messages that the page is yet to receive. */
async function openPageBesideSender(openPeerIds: readonly string[]) {
    const sender = new EdgeRoom({ layout: ORIGIN_AT_PAGE });
    const messages = [createRoomSend('a', 'first'), createRoomSend('a', 'second')];
    const copies = await readCopiesToPage(sender, messages);
    const page = await openPage(openPeerIds);
    return {
        page,
        receive: async (index: number): Promise<void> => {
            page.startReceive(copies[index]!, 'a');
            await advanceUntil(() => page.delivered.length === index + 1, 1);
            expect(page.delivered).toHaveLength(index + 1);
        },
        /** Whether the sender knows of each message that the page has it, by what reached it from the page. */
        readConfirmed: async (): Promise<readonly boolean[]> => {
            for (const confirmation of page.readSent('a')) {
                await sender.page('a').receiveFrame(JSON.stringify(confirmation), 'y');
            }
            await runWithoutTimers();
            return messages.map((message) => sender.isConfirmedBy('a', message, 'y'));
        }
    };
}

/** What the page's neighbour `a` sends it of `messages`. The fixture names the layout by the bare room id, a browser by the scoped one. */
async function readCopiesToPage(sender: EdgeRoom, messages: readonly ALMessage[]): Promise<readonly ALMessage[]> {
    for (const message of messages) {
        await sender.page('a').enqueue(message);
    }
    return (await sender.page('a').readSent('y')).map((copy) => ({
        ...copy,
        forwarding: { ...copy.forwarding, overlayId: toScopedOverlayId(ORIGIN_ROOM) }
    }));
}

/** What a browser still runs of a page that is hidden away: promises and WebCrypto, and no timer. */
async function runWithoutTimers(): Promise<void> {
    for (let turn = 0; turn < 50; turn += 1) {
        await settlePendingWebCrypto();
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
}
