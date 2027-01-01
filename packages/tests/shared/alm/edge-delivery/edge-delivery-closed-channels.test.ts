import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRoomSend, EdgeRoom } from './edge-delivery-room-fixture.ts';

describe('a receipted room send while no channel of its page is open', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('waits over %s until a channel opens, as its time over RTC starts when a copy leaves', async (_name, sendingSessionIds) => {
        const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] }, sendingSessionIds });
        await room.run(100);
        const lane = room.page('a').readLane('b');
        const closed = { ...lane.readHealth(), readyState: 'connecting' } as const;
        const health = vi.spyOn(lane, 'readHealth').mockReturnValue(closed);
        const message = createRoomSend('a', 'hello', 'receiver');
        await room.page('a').enqueue(message);

        await room.run(12_000, 100);
        expect(room.readReceipts('a', message)).toEqual([]);
        health.mockRestore();
        await room.run(2_000, 100);

        expect(await room.readApplicationsWith(message)).toEqual(['b']);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ kind: 'acknowledgement', complete: true });
    });
});
