import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { CircuitBreaker } from '@shared/resilience/circuit-breaker.ts';

import { createRoomSend, EdgeRoom, fillLane, overrideLaneHealth } from './edge-delivery-room-fixture.ts';

/** More than the failures in a row that open the breaker. */
const MESSAGE_COUNT = 20;

/** Ten failures stop every RTC send of the page for a while, also its confirmations of what others sent. */
describe('the circuit breaker of a page whose link is bad', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each<[string, Partial<ALMessage>]>([
        ['that wait for room', {}],
        ['that ask to be refused at a full channel', { qos: { congestion: { algo: 'reject' } } }]
    ])('counts no failure for the resends of messages %s, while the channel is full', async (_name, change) => {
        const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] } });
        room.loses = () => true;
        const messages = Array.from({ length: MESSAGE_COUNT }, (_, index) => ({ ...createRoomSend('a', `message ${index}`), ...change }));
        for (const message of messages) {
            await room.page('a').enqueue(message);
        }
        await room.run(100);
        const failures = vi.spyOn(CircuitBreaker.prototype, 'failureCountAt');
        const drain = fillLane(room, 'a', 'b');
        await room.run(6_000, 100);

        expect(failures).not.toHaveBeenCalled();
        drain();
        room.loses = () => false;
        await room.run(1_500, 50);
        expect(room.deliveredIds('b').toSorted()).toEqual(messages.map(({ id }) => id.msgId).toSorted());
    });

    it.each(['connecting', 'closed'] as const)('counts no failure for messages while the channel is %s', async (readyState) => {
        const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] } });
        await room.run(100);
        const failures = vi.spyOn(CircuitBreaker.prototype, 'failureCountAt');
        const open = overrideLaneHealth(room, ['a', 'b'], (health) => ({ ...health, readyState }));
        const messages = Array.from({ length: MESSAGE_COUNT }, (_, index) => createRoomSend('a', `message ${index}`));
        for (const message of messages) {
            await room.page('a').enqueue(message);
        }
        await room.run(6_000, 100);

        expect(failures).not.toHaveBeenCalled();
        open();
        await room.run(1_500, 50);
        expect(room.deliveredIds('b').toSorted()).toEqual(messages.map(({ id }) => id.msgId).toSorted());
    });
});
