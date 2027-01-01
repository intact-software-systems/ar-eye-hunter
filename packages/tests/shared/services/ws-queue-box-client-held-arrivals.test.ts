import { describe, expect, it, vi } from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { Either } from '@shared/resilience/Either.ts';
import { WsQueueBoxClientHeldArrivals } from '@shared/services/ws-queue-box-client/ws-queue-box-client-held-arrivals.ts';

describe('the arrivals a WS client holds until a consumer takes them', () => {
    it('are admitted one after another in the order they came, later ones behind them', async () => {
        const session = createHeldArrivals();
        const [first, second, third] = ['a', 'b', 'c'].map(createArrival);
        await session.held.accept(first);
        await session.held.accept(second);

        session.consumes = () => true;
        const released = session.held.release();
        expect((await session.held.accept(third)).right).toEqual({ kind: 'pending-admission' });
        await released;

        expect(session.admitted).toEqual([first.id.msgId, second.id.msgId, third.id.msgId]);
        expect(session.mostAtOnce).toBe(1);
    });

    it('stay held while another kind is let in, and one that fails does not stop the next', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const session = createHeldArrivals();
        const [waiting, failing, last] = ['waiting', 'failing', 'last'].map(createArrival);
        for (const message of [waiting, failing, last]) {
            await session.held.accept(message);
        }
        session.fails = (message) => message === failing;
        session.consumes = (message) => message !== waiting;
        await session.held.release();
        expect(session.admitted).toEqual([last.id.msgId]);
        expect(errors).toHaveBeenCalledOnce();

        session.consumes = () => true;
        await session.held.release();
        expect(session.admitted).toEqual([last.id.msgId, waiting.id.msgId]);
        errors.mockRestore();
    });

    it('count each message once, and past the bound a new one is neither kept nor admitted', async () => {
        const session = createHeldArrivals();
        const arrivals = Array.from({ length: AL_VOLATILE_SESSION_LIMITS.maxAdmissions }, (_, index) => createArrival(`${index}`));
        for (const message of [...arrivals, ...arrivals]) {
            expect((await session.held.accept(message)).right).toEqual({ kind: 'pending-admission' });
        }
        expect((await session.held.accept(createArrival('over'))).right).toMatchObject({ kind: 'not-admitted', reason: 'overloaded' });

        session.held.clear();
        session.consumes = () => true;
        await session.held.release();
        expect(session.admitted).toEqual([]);
    });
});

interface HeldArrivalsSession {
    readonly held: WsQueueBoxClientHeldArrivals;
    readonly admitted: string[];
    mostAtOnce: number;
    consumes: (message: ALMessage) => boolean;
    fails: (message: ALMessage) => boolean;
}

function createHeldArrivals(): HeldArrivalsSession {
    let running = 0;
    const session: HeldArrivalsSession = {
        held: new WsQueueBoxClientHeldArrivals({
            hasConsumer: (message) => session.consumes(message),
            admit: async (message) => {
                running += 1;
                session.mostAtOnce = Math.max(session.mostAtOnce, running);
                await Promise.resolve();
                running -= 1;
                if (session.fails(message)) {
                    throw new Error('The store refused the write');
                }
                session.admitted.push(message.id.msgId);
                return Either.ofRight({ kind: 'admitted' });
            }
        }),
        admitted: [],
        mostAtOnce: 0,
        consumes: () => false,
        fails: () => false
    };
    return session;
}

function createArrival(resourceId: string): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: 1_000,
        senderId: 'server',
        route: { topicId: 'chat', resourceId, contextId: 'conversation' },
        toPeerId: 'self',
        typeId: 'chat.message.v1',
        resource: {},
        options: { ttlMs: 30_000 }
    });
}
