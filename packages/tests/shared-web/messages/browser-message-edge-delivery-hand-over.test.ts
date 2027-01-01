import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { AL_EDGE_COPY_TYPE_ID } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';

import { createRoomSend } from '../../shared/alm/edge-delivery/edge-delivery-room-fixture.ts';
import { createSendingPage } from './browser-message-edge-room-fixture.ts';

describe('a room message over RTC with the server as its fallback, whose two ends own the RTC delivery', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('goes to the server over %s once its time is over, for those alone who did not confirm', async (_name, sendingSessionIds) => {
        const page = createSendingPage({ sendingSessionIds });
        page.room.loses = ({ toPeerId, message }) => (toPeerId === 'd' || toPeerId === 'e') && message.id.senderId === 'a';
        const message = createRoomSend('a', 'hello', 'receiver');
        const handle = page.send(message);
        await page.room.run(200);
        page.leave('e');
        expect(page.wsMessages).toEqual([]);

        await page.room.run(10_000, 100);

        expect(page.wsMessages.map(({ id }) => id.msgId)).toEqual([message.id.msgId]);
        expect(resolveALFrozenMulticastAudience(page.wsMessages[0]!.targets)?.recipientPeerIds).toEqual(['d', 'e']);
        expect(handle.lifecycle()).toMatchObject({
            evidence: { carrierFallback: { from: 'rtc', to: 'ws', reason: 'receipt-exhausted' } }
        });
        expect(['failed', 'acknowledged']).not.toContain(handle.lifecycle().state);

        const copies = page.room.carried.length;
        await page.room.run(3_000, 100);
        expect(page.room.carried.slice(copies).filter(({ message: frame }) => frame.payload.typeId === AL_EDGE_COPY_TYPE_ID)).toEqual([]);
    });

    it.each(toEverybodyHasItCases())(
        'ends acknowledged over $way, and never goes to the server, which $server, when everybody had it before its page woke with its $first after $frozenMs ms',
        async ({ sendingSessionIds, serverVerdict, first, frozenMs }) => {
            const page = createSendingPage({ sendingSessionIds, serverVerdict });
            page.room.linkDelayMs = 20;
            const message = createRoomSend('a', 'hello', 'receiver');
            const handle = page.send(message);
            await page.room.freeze('a');
            await page.room.run(frozenMs, 100);

            await page.room.wake('a', first);
            await page.room.run(32_000 - frozenMs, 100);

            expect(handle.lifecycle().state).toBe('acknowledged');
            expect(page.wsMessages).toEqual([]);
            expect(await page.room.readApplicationsWith(message)).toEqual(['b', 'c', 'd', 'e']);
        }
    );
});

/** Each way, each answer of the server, and each thing a browser may give a waking page first. */
function toEverybodyHasItCases() {
    const ways = [{ way: 'this way', sendingSessionIds: undefined }, { way: 'today\'s way', sendingSessionIds: [] }];
    const servers: readonly { readonly server: string; readonly serverVerdict: ALDeliveryAdmissionVerdict | undefined; }[] = [
        { server: 'has no route', serverVerdict: { kind: 'unroutable', reason: 'no-route', detail: 'no route' } },
        { server: 'refuses for capacity', serverVerdict: { kind: 'refused', reason: 'capacity', detail: 'full' } },
        { server: 'never confirms', serverVerdict: undefined }
    ];
    return ways.flatMap((way) =>
        servers.flatMap((server) =>
            (['timers', 'messages'] as const).flatMap((first) => [10_000, 20_000].map((frozenMs) => ({ ...way, ...server, first, frozenMs })))
        )
    );
}
