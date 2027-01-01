import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    AL_VOLATILE_SESSION_LIMITS,
    ALVolatileSessionBudget
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';

import { createRoomSend, EdgeRoom } from './edge-delivery-room-fixture.ts';

describe.each([
    ['this way', undefined],
    ['today\'s way', []]
])('the volatile budget of the pages in a room, over %s', (_name, sendingSessionIds) => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    function createBudgetedRoom() {
        const layout = { a: ['b'], b: ['a', 'c'], c: ['b'] };
        const budgets = new Map(
            Object.keys(layout).map((sessionId) => [sessionId, new ALVolatileSessionBudget(AL_VOLATILE_SESSION_LIMITS)])
        );
        const countAdmissions = () =>
            Object.fromEntries([...budgets].map(([sessionId, budget]) => {
                const { own, inbound } = budget.readReport(Date.now());
                return [sessionId, { own: own.admissions, inbound: inbound.admissions }];
            }));
        return { room: new EdgeRoom({ layout, sendingSessionIds, volatileBudgets: budgets }), countAdmissions };
    }

    it('counts the messages of their applications and no receipt, at who sends, passes on and takes one', async () => {
        const { room, countAdmissions } = createBudgetedRoom();
        for (let index = 0; index < 5; index += 1) {
            await room.page('a').enqueue(createRoomSend('a', `message ${index}`));
            await room.run(100);
        }

        expect(room.deliveredIds('c')).toHaveLength(5);
        expect(countAdmissions()).toEqual({
            a: { own: 5, inbound: 0 },
            b: { own: 0, inbound: 5 },
            c: { own: 0, inbound: 5 }
        });
    });

    it('counts a message once at its sender, however often it goes again', async () => {
        const { room, countAdmissions } = createBudgetedRoom();
        room.loses = () => true;
        await room.page('a').enqueue(createRoomSend('a', 'hello'));
        await room.run(7_000, 100);

        expect(room.carried.length).toBeGreaterThan(2);
        expect(countAdmissions().a).toEqual({ own: 1, inbound: 0 });
    });
});
