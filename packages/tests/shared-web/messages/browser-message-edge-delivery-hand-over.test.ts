import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { AL_EDGE_COPY_TYPE_ID } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';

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

    describe('whose page was frozen for 20 s while everybody confirmed', () => {
        const sendAndFreeze = async (sendingSessionIds: readonly string[] | undefined) => {
            const page = createSendingPage({ sendingSessionIds });
            page.room.linkDelayMs = 20;
            const message = createRoomSend('a', 'hello', 'receiver');
            const handle = page.send(message);
            await page.room.freeze('a');
            await page.room.run(20_000, 100);

            await page.room.wake('a', 'timers');
            await page.room.run(6_000, 100);
            return { page, message, handle };
        };

        it('goes to the server once over this way, as its time is over, and does not fail', async () => {
            const { page, message, handle } = await sendAndFreeze(undefined);

            expect(page.wsMessages.map(({ id }) => id.msgId)).toEqual([message.id.msgId]);
            expect(handle.lifecycle()).toMatchObject({
                evidence: { carrierFallback: { from: 'rtc', to: 'ws', reason: 'receipt-exhausted' } }
            });
            expect(['failed', 'expired']).not.toContain(handle.lifecycle().state);
            expect(await page.room.readApplicationsWith(message)).toEqual(['b', 'c', 'd', 'e']);
        });

        it('does not go to the server over today\'s way', async () => {
            const { page, handle } = await sendAndFreeze([]);

            expect(page.wsMessages).toEqual([]);
            expect(handle.lifecycle().state).toBe('acknowledged');
        });
    });
});
