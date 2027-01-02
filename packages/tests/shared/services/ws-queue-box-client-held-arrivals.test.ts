import { describe, expect, it } from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALMessageEnvelopeBytes } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { Either } from '@shared/resilience/Either.ts';
import { WsQueueBoxClientHeldArrivals } from '@shared/services/ws-queue-box-client/ws-queue-box-client-held-arrivals.ts';

import { captureConsoleErrors } from '../../capture-console-errors.ts';

const CREATED_AT_MS = 1_000;
const EXPIRES_AT_MS = 31_000;
const LARGE_TEXT = 'x'.repeat(60_000);

describe('the arrivals a WS client holds until a consumer takes them', () => {
    it('are admitted one after another in the order they came, later ones behind them', async () => {
        const session = createHeldArrivals();
        const [first, second, third] = ['a', 'b', 'c'].map((id) => createArrival(id));
        await session.held.accept(first);
        await session.held.accept(second);

        session.consumes = () => true;
        const released = session.held.release();
        expect((await session.held.accept(third)).right).toEqual({ kind: 'pending-admission' });
        await released;

        expect(session.admitted).toEqual([first.id.msgId, second.id.msgId, third.id.msgId]);
        expect(session.mostAtOnce).toBe(1);
    });

    it('let a live value that comes meanwhile pass them', async () => {
        const session = createHeldArrivals();
        const first = createArrival('first');
        const live: ALMessage = {
            ...createArrival('live'),
            delivery: { reliability: 'best-effort', ack: 'none' },
            qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'pose' } } }
        };
        await session.held.accept(first);

        session.consumes = () => true;
        const released = session.held.release();
        expect((await session.held.accept(live)).right).toEqual({ kind: 'admitted' });
        await released;
    });

    it('stay held while another kind is let in, and one that fails does not stop the next', async () => {
        const errors = captureConsoleErrors();
        const session = createHeldArrivals();
        const [waiting, failing, last] = ['waiting', 'failing', 'last'].map((id) => createArrival(id));
        for (const message of [waiting, failing, last]) {
            await session.held.accept(message);
        }
        session.fails = (message) => message === failing;
        session.consumes = (message) => message !== waiting;
        await session.held.release();
        expect(session.admitted).toEqual([last.id.msgId]);
        expect(errors).toHaveLength(1);

        session.consumes = () => true;
        await session.held.release();
        expect(session.admitted).toEqual([last.id.msgId, waiting.id.msgId]);
    });

    it('count each message once, and past the bound a new one is neither kept nor admitted, and its refusal is recorded', async () => {
        const session = createHeldArrivals();
        await fillWithMessages(session.held);
        const over = createArrival('over');

        expect((await session.held.accept(over)).right).toMatchObject({ kind: 'not-admitted', reason: 'overloaded' });
        expect(session.outcomes).toEqual([
            expect.objectContaining({
                kind: 'admission-outcome',
                workerId: 'worker',
                msgId: over.id.msgId,
                carrier: 'ws',
                fromPeerId: 'server',
                outcome: 'rejected',
                reason: 'overloaded'
            })
        ]);
    });

    it('are told apart by sender, when two senders gave their messages one id', async () => {
        const session = createHeldArrivals();
        const first = createArrival('first');
        await session.held.accept(first);
        await session.held.accept({ ...first, id: { ...first.id, senderId: 'another' } });

        session.consumes = () => true;
        await session.held.release();

        expect(session.admitted).toEqual([first.id.msgId, first.id.msgId]);
    });

    it('make room for a new one once they expired', async () => {
        const session = createHeldArrivals();
        await fillWithMessages(session.held);
        session.nowMs = EXPIRES_AT_MS - 1;
        const live = createArrival('live', EXPIRES_AT_MS + 30_000);
        expect((await session.held.accept(live)).right).toMatchObject({ kind: 'not-admitted' });

        session.nowMs = EXPIRES_AT_MS;
        expect((await session.held.accept(live)).right).toEqual({ kind: 'pending-admission' });
        session.consumes = () => true;
        await session.held.release();

        expect(session.admitted).toEqual([live.id.msgId]);
    });

    it('take no more bytes than a session may keep, and give them back once they are admitted', async () => {
        const session = createHeldArrivals();
        const admittedAtOnce = await fillWithBytes(session.held);
        expect(admittedAtOnce).toBeLessThan(AL_VOLATILE_SESSION_LIMITS.maxAdmissions);

        session.consumes = () => true;
        await session.held.release();
        session.consumes = () => false;

        expect(await fillWithBytes(session.held)).toBe(admittedAtOnce);
    });
});

/** Each message is sent twice, and a copy takes no place of its own. */
async function fillWithMessages(held: WsQueueBoxClientHeldArrivals): Promise<void> {
    const arrivals = Array.from({ length: AL_VOLATILE_SESSION_LIMITS.maxAdmissions }, (_, index) => createArrival(`${index}`));
    for (const message of [...arrivals, ...arrivals]) {
        expect((await held.accept(message)).right).toEqual({ kind: 'pending-admission' });
    }
}

/** Answers how many large messages fitted, which is within one of the byte limit. */
async function fillWithBytes(held: WsQueueBoxClientHeldArrivals): Promise<number> {
    for (let count = 0;; count += 1) {
        const message = createArrival('large', EXPIRES_AT_MS, LARGE_TEXT);
        if ((await held.accept(message)).right?.kind === 'not-admitted') {
            expect(Math.floor(AL_VOLATILE_SESSION_LIMITS.maxBytes / toALMessageEnvelopeBytes(message))).toBe(count);
            return count;
        }
    }
}

interface HeldArrivalsSession {
    readonly held: WsQueueBoxClientHeldArrivals;
    readonly admitted: string[];
    readonly outcomes: ALInboundRuntimeDiagnosticsEvent[];
    nowMs: number;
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
            },
            expiryClock: { nowMs: () => session.nowMs },
            workerId: 'worker',
            diagnostics: (event) => session.outcomes.push(event)
        }),
        admitted: [],
        outcomes: [],
        nowMs: CREATED_AT_MS,
        mostAtOnce: 0,
        consumes: () => false,
        fails: () => false
    };
    return session;
}

function createArrival(resourceId: string, expiresAtMs = EXPIRES_AT_MS, resource = ''): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: CREATED_AT_MS,
        senderId: 'server',
        route: { topicId: 'chat', resourceId, contextId: 'conversation' },
        toPeerId: 'self',
        typeId: 'chat.message.v1',
        resource,
        options: { ttlMs: expiresAtMs - CREATED_AT_MS }
    });
}
