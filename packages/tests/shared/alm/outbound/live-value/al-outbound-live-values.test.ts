import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage, type ALNackReason } from '@shared/al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS, toALMessageEnvelopeBytes } from '@shared/al-contracts/al-message-resource-limits.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundMessageRuntime,
    ALOutboundRuntimeStores,
    ALOutboundSettledSendResult
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AL_VOLATILE_SESSION_LIMITS, ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { toTestALNackPayload } from '../../../../al-control-test-payloads.ts';
import { createDefaultOutboundTestRuntime, createDefaultOutboundTestStores } from '../../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../../outbound-test-payload.ts';

const START_MS = Date.parse('2026-01-01T00:00:00Z');
const LIFETIME_MS = 1_000;
/** Past the next offer of a copy its channel did not take. */
const RETRIED_MS = 60;

type Channel = ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['sendPreparedMessage'];
type Signer = ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['signAdmittedMessage'];

interface PageInput {
    readonly neighbours: readonly string[];
    /** Absent, the page signs nothing. */
    readonly sign?: Signer;
    /** Absent, nothing is counted. */
    readonly budget?: ALVolatileSessionBudget;
    /** What a channel does with a value; absent, it takes the value unless it is closed. */
    readonly offer?: Channel;
}

interface Page {
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    /** What each channel took, in order, as `neighbour value`. */
    readonly sent: string[];
    /** The neighbours whose channel takes nothing. */
    readonly closed: Set<string>;
    readonly settlements: ALDeliverySettlement[];
    /** How often the page read its stored messages. */
    readonly durableReads: () => number;
}

beforeEach(() => {
    vi.useFakeTimers({ now: START_MS });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('a live value a page sends', () => {
    it('is in every neighbour\'s channel when its send answers, and no lane holds it', async () => {
        const page = openPage({ neighbours: ['b', 'c'] });
        const value = createValue(1);

        const { verdict, message } = await page.runtime.enqueueIfAbsent(value);

        expect(page.sent).toEqual(['b 1', 'c 1']);
        expect(verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 0 });
        expect(message).toEqual(value);
        expect(await page.runtime.hasAdmitted(value.id.msgId, toPlan(value, []))).toBe(false);
        expect(readEnds(page)).toEqual(['1 sent', '1 sent']);
    });

    it('is sent as the one a page passes on, with the plan it was given', async () => {
        const page = openPage({ neighbours: ['b'] });
        const value = createValue(1);

        await page.runtime.enqueueIfAbsent(value, toPlan(value, ['d']));
        await page.runtime.retransmitAdmittedMessage({ msg: value, plan: toPlan(value, ['e']), attemptIdentity: 'added' });

        expect(page.sent).toEqual(['d 1', 'e 1']);
    });

    it('waits as the newest of its stream for a closed channel, while the open one gets each', async () => {
        const page = openPage({ neighbours: ['b', 'c'] });
        page.closed.add('c');
        for (const n of [1, 2, 3]) {
            await page.runtime.enqueueIfAbsent(createValue(n));
        }
        await page.runtime.enqueueIfAbsent(createValue(4, 'other'));
        page.closed.clear();
        await vi.advanceTimersByTimeAsync(RETRIED_MS);
        await vi.advanceTimersByTimeAsync(LIFETIME_MS);

        expect(page.sent).toEqual(['b 1', 'b 2', 'b 3', 'b 4', 'c 3', 'c 4']);
        expect(readEnds(page)).toEqual(['1 sent', '1 superseded', '2 sent', '2 superseded', '3 sent', '4 sent', '3 sent', '4 sent']);
    });

    it('is not sent after a newer one that was signed first', async () => {
        const signed = new Map<string, () => void>();
        const page = openPage({
            neighbours: ['b'],
            sign: async (message) => {
                await new Promise<void>((resolve) => signed.set(message.route.resourceId, resolve));
                return Either.ofRight(message);
            }
        });
        page.closed.add('b');
        const sends = [1, 2].map((n) => page.runtime.enqueueIfAbsent(createValue(n)));
        signed.get('2')!();
        await sends[1];
        signed.get('1')!();
        expect((await sends[0]!).verdict.kind).toBe('superseded');
        page.closed.clear();
        await vi.advanceTimersByTimeAsync(RETRIED_MS);

        expect(page.sent).toEqual(['b 2']);
        expect(readEnds(page)).toEqual(['2 sent']);
    });

    it.each([
        { made: 'later', values: [createValue(1), createValue(2)] },
        { made: 'in the same millisecond', values: [createValue(1), { ...createValue(1), route: createValue(2).route }] }
    ])('is not sent after one made $made that was signed first and has left', async ({ values }) => {
        const signed = new Map<string, () => void>();
        const page = openPage({
            neighbours: ['b'],
            sign: async (message) => {
                await new Promise<void>((resolve) => signed.set(message.route.resourceId, resolve));
                return Either.ofRight(message);
            }
        });
        const sends = values.map((value) => page.runtime.enqueueIfAbsent(value));
        signed.get('2')!();
        await sends[1];
        signed.get('1')!();

        expect((await sends[0]!).verdict.kind).toBe('superseded');
        expect(page.sent).toEqual(['b 2']);
    });

    it('is sent once when it is given twice, and again when it was not taken', async () => {
        const page = openPage({ neighbours: ['b'] });
        const unrouted: string[] = [];
        const alone = openPage({ neighbours: unrouted });
        const value = createValue(1);

        const given = [await page.runtime.enqueueIfAbsent(value), await page.runtime.enqueueIfAbsent(value)];
        const refused = await alone.runtime.enqueueIfAbsent(value);
        unrouted.push('b');
        const repeated = await alone.runtime.enqueueIfAbsent(value);

        expect(given.map(({ verdict }) => verdict.kind)).toEqual(['admitted', 'duplicate']);
        expect(page.sent).toEqual(['b 1']);
        expect([refused, repeated].map(({ verdict }) => verdict.kind)).toEqual(['unroutable', 'admitted']);
    });

    it('takes no lane in a batch with other messages, and each keeps its place in the answer', async () => {
        const page = openPage({ neighbours: ['b'] });
        const command = toReceipted(createValue(2));
        const values = [createValue(1), createValue(3, 'other')];

        const results = await page.runtime.enqueueAllIfAbsent([values[0]!, command, values[1]!], null);

        expect(results.map(({ message }) => message.route.resourceId)).toEqual(['1', '2', '3']);
        expect(page.sent).toEqual(['b 1', 'b 3']);
        expect(
            await Promise.all([values[0]!, command].map(({ id }, index) => page.runtime.hasAdmitted(id.msgId, toPlan(command, [`${index}`]))))
        ).toEqual([false, true]);
    });

    it.each(
        [
            { reason: 'no-route', kind: 'not-handled' },
            { reason: 'overloaded', kind: 'not-handled' },
            { reason: 'unsupported', kind: 'committed' }
        ] as const
    )('has the $reason of its server answered in memory, also after many values passed on', async ({ reason, kind }) => {
        const page = openPage({ neighbours: ['b'] });
        const value = createValue(1);
        await page.runtime.enqueueIfAbsent(value);
        for (let n = 2; n <= AL_VOLATILE_SESSION_LIMITS.maxAdmissions + 2; n += 1) {
            await page.runtime.enqueueIfAbsent(createValue(n, `stream-${n}`), toPlan(createValue(n), ['d']));
        }
        const refusal = createRefusal(value, reason);
        const readsBefore = page.durableReads();

        const answers = [await page.runtime.acceptControlMessage(refusal, 'trusted-server'), await page.runtime.acceptServerControl(refusal)];

        expect(answers[0]).toEqual({ kind });
        expect(page.durableReads()).toBe(readsBefore);
        expect(page.settlements.filter((settled) => settled.kind === 'relay-rejected')).toHaveLength(kind === 'committed' ? 2 : 0);
    });

    it('takes a refusal only from the page\'s own server', async () => {
        const page = openPage({ neighbours: ['b'] });
        const value = createValue(1);
        await page.runtime.enqueueIfAbsent(value);

        expect(await page.runtime.acceptControlMessage(createRefusal(value, 'unsupported'), 'peer')).toEqual({ kind: 'not-handled' });
        expect(page.settlements.map(({ kind }) => kind)).not.toContain('relay-rejected');
    });

    it('reads sent, not superseded, when a newer one comes while its channel takes it', async () => {
        const page = openPage({ neighbours: ['b'] });

        await Promise.all([1, 2].map((n) => page.runtime.enqueueIfAbsent(createValue(n))));

        expect(page.sent).toEqual(['b 1', 'b 2']);
        expect(readEnds(page)).toEqual(['1 sent', '2 sent']);
    });

    it('is taken back from a channel that still waits to open when a newer one comes', async () => {
        const page = openPage({
            neighbours: ['b'],
            offer: async (_prepared, _phase, { signal }) => ({
                status: 'queued',
                submissionAttempted: false,
                settled: new Promise((resolve) => signal.addEventListener('abort', () => resolve({ status: 'cancelled', submissionAttempted: false })))
            })
        });
        for (const n of [1, 2]) {
            await page.runtime.enqueueIfAbsent(createValue(n));
        }

        expect(readEnds(page)).toEqual(['1 superseded']);
    });

    it.each<{ fault: string; offer: Channel; offeredAtMs: readonly number[]; }>([
        {
            fault: 'throws',
            offer: async () => {
                throw new Error('native');
            },
            offeredAtMs: [0, 1, 3, 7, 15, 31]
        },
        {
            fault: 'answers failed',
            offer: async () => ({ status: 'failed', submissionAttempted: true, retryAfterMs: 50 }),
            offeredAtMs: [0, 1, 3, 7, 15, 31]
        },
        {
            fault: 'loses what it queued',
            offer: async () => ({ status: 'queued', submissionAttempted: false, settled: Promise.reject(new Error('gone')) }),
            offeredAtMs: [0, 1, 3, 7, 15, 31]
        },
        {
            fault: 'names its own wait',
            offer: async () => ({ status: 'not-ready', submissionAttempted: false, retryAfterMs: 400 }),
            offeredAtMs: [0, 400, 800]
        }
    ])('is offered again until its deadline, after a failure ever later, to a channel that $fault', async ({ offer, offeredAtMs }) => {
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        const page = openPage({ neighbours: ['b'], offer });

        await page.runtime.enqueueIfAbsent(createValue(0));
        await vi.advanceTimersByTimeAsync(LIFETIME_MS);

        expect(page.settlements.flatMap(({ kind, atMs }) => kind === 'attempt-started' ? [atMs - START_MS] : [])).toEqual(offeredAtMs);
        expect(page.settlements.at(-1)).toMatchObject({ kind: 'expired', atMs: START_MS + LIFETIME_MS });
    });

    it('does not leave when its signature takes it over the size limit', async () => {
        const value = createValue(1, 'pose', '"'.repeat(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes / 2 - 300));
        const room = AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes - toALMessageEnvelopeBytes(value);
        const page = openPage({
            neighbours: ['b'],
            sign: async (message) => Either.ofRight({ ...message, id: { ...message.id, traceId: 'x'.repeat(room + 2) } })
        });

        const { verdict } = await page.runtime.enqueueIfAbsent(value);

        expect(room).toBeGreaterThan(0);
        expect(verdict).toEqual({ kind: 'failed', detail: 'AL envelope exceeds the byte limit' });
        expect(page.sent).toEqual([]);
    });

    it.each(
        [
            { event: 'its deadline passes', act: () => vi.setSystemTime(START_MS + 2 * LIFETIME_MS), verdict: { kind: 'admitted', queuedAttempts: 0 } },
            { event: 'the page cancels it', act: (page: Page, { id }: ALMessage) => page.runtime.cancel(id.msgId, id.traceId), verdict: { kind: 'admitted' } },
            { event: 'the page closes', act: (page: Page) => page.runtime.dispose(), verdict: { kind: 'skipped', reason: 'disposed' } }
        ] as const
    )('is not sent when $event while it is signed', async ({ act, verdict }) => {
        let finishSigning = (): void => {};
        const page = openPage({
            neighbours: ['b'],
            sign: async (message) => {
                await new Promise<void>((resolve) => (finishSigning = resolve));
                return Either.ofRight(message);
            }
        });
        const value = createValue(1);
        const sending = page.runtime.enqueueIfAbsent(value);
        const acting = act(page, value);
        finishSigning();
        await acting;

        expect((await sending).verdict).toMatchObject(verdict);
        expect(page.sent).toEqual([]);
    });

    it('ends at its deadline while its channel stays closed', async () => {
        const page = openPage({ neighbours: ['b'] });
        page.closed.add('b');
        const { verdict } = await page.runtime.enqueueIfAbsent(createValue(1));
        await vi.advanceTimersByTimeAsync(LIFETIME_MS + RETRIED_MS);
        page.closed.clear();
        await vi.advanceTimersByTimeAsync(RETRIED_MS);

        expect(verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 1 });
        expect(page.sent).toEqual([]);
        expect(readEnds(page)).toEqual(['1 expired']);
    });

    it.each(['cancel', 'handOver', 'dispose'] as const)('is not sent once the page calls %s', async (call) => {
        const page = openPage({ neighbours: ['b'] });
        page.closed.add('b');
        const value = createValue(1);
        await page.runtime.enqueueIfAbsent(value);
        await page.runtime.enqueueIfAbsent(createValue(2, 'other'));

        await page.runtime[call](value.id.msgId, value.id.traceId);
        page.closed.clear();
        await vi.advanceTimersByTimeAsync(LIFETIME_MS);

        expect(page.sent).toEqual(call === 'dispose' ? [] : ['b 2']);
    });

    it('takes the place of the oldest one while the unsent ones are too large together, and not once they left', async () => {
        const page = openPage({ neighbours: ['b'] });
        const createLarge = (n: number): ALMessage => createValue(n, `stream-${n}`, 'x'.repeat(60_000));
        const fitting = Math.floor(AL_VOLATILE_SESSION_LIMITS.maxBytes / toALMessageEnvelopeBytes(createLarge(100)));
        const sendOnceOpen = async (values: readonly ALMessage[]): Promise<void> => {
            page.closed.add('b');
            for (const value of values) {
                await page.runtime.enqueueIfAbsent(value);
            }
            page.closed.clear();
            await vi.advanceTimersByTimeAsync(RETRIED_MS);
        };

        await sendOnceOpen(Array.from({ length: fitting + 1 }, (_, index) => createLarge(100 + index)));
        await sendOnceOpen(Array.from({ length: fitting }, (_, index) => createLarge(300 + index)));

        expect(readEnds(page).filter((end) => !end.endsWith('sent'))).toEqual(['100 failed']);
        expect(page.sent).toHaveLength(2 * fitting);
    });

    it('takes the place of the oldest one once the page holds too many unsent', async () => {
        const page = openPage({ neighbours: ['b'] });
        page.closed.add('b');
        for (let n = 0; n <= AL_VOLATILE_SESSION_LIMITS.maxAdmissions; n += 1) {
            await page.runtime.enqueueIfAbsent(createValue(n, `stream-${n}`));
        }
        page.closed.clear();
        await vi.advanceTimersByTimeAsync(RETRIED_MS);

        expect(page.sent).toHaveLength(AL_VOLATILE_SESSION_LIMITS.maxAdmissions);
        expect(page.sent[0]).toBe('b 1');
        expect(readEnds(page)[0]).toBe('0 failed');
    });

    it('is refused when the page cannot sign it, and has no route without a neighbour', async () => {
        const unsigned = openPage({ neighbours: ['b'], sign: async () => Either.ofLeft('no key') });
        const alone = openPage({ neighbours: [] });

        expect((await unsigned.runtime.enqueueIfAbsent(createValue(1))).verdict).toEqual({ kind: 'refused', reason: 'unsupported', detail: 'no key' });
        expect((await alone.runtime.enqueueIfAbsent(createValue(1))).verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect(unsigned.sent).toEqual([]);
    });

    it('counts against the volatile budget until its deadline, as any message in memory', async () => {
        const page = openPage({ neighbours: ['b'], budget: new ALVolatileSessionBudget({ ...AL_VOLATILE_SESSION_LIMITS, maxAdmissions: 1 }) });
        const sendValue = async (n: number) => (await page.runtime.enqueueIfAbsent(createValue(n))).verdict;

        const verdicts = [await sendValue(1), await sendValue(2)];
        vi.setSystemTime(START_MS + 2 * LIFETIME_MS);
        verdicts.push(await sendValue(3_000));

        expect(verdicts).toMatchObject([{ kind: 'admitted' }, { kind: 'refused', reason: 'capacity', limit: 'admissions' }, { kind: 'admitted' }]);
        expect(page.sent).toEqual(['b 1', 'b 3000']);
    });

    it('reads failed when its plan cannot be made', async () => {
        const page = openPage({ neighbours: ['b'] });
        const { route: _route, ...unroutable } = createValue(1);

        const { verdict } = await page.runtime.enqueueIfAbsent({ ...unroutable, route: undefined! });

        expect(verdict.kind).toBe('failed');
    });

    it('takes a lane when it asks for a receipt', async () => {
        const page = openPage({ neighbours: ['b'] });
        const value = createValue(1);
        const receipted = toReceipted(value);

        await page.runtime.enqueueIfAbsent(receipted);

        expect(await page.runtime.hasAdmitted(receipted.id.msgId, toPlan(receipted, []))).toBe(true);
    });
});

function openPage({ neighbours, sign, budget, offer }: PageInput): Page {
    const page = { sent: [] as string[], closed: new Set<string>(), settlements: [] as ALDeliverySettlement[] };
    const { stores, readCount } = createCountedStores();
    const runtime = createDefaultOutboundTestRuntime({
        carrier: 'rtc',
        stores,
        volatileStores: createVolatileALOutboundRuntimeStores({ decodePrepared: decodeOutboundTestPayload }, createVolatileALOutboundMemory({}, budget)),
        settlements: (settlement) => page.settlements.push(settlement),
        planOutgoingMessage: (message) => toPlan(message, neighbours),
        signAdmittedMessage: sign,
        liveValueCarrier: { timers: createDefaultTimers(), toHopPeerId: (prepared) => prepared.hop! },
        sendPreparedMessage: offer ?? (async ({ hop, value }): Promise<ALOutboundSettledSendResult> => {
            if (page.closed.has(hop!)) {
                return { status: 'not-ready', submissionAttempted: false, retryAfterMs: 50 };
            }
            page.sent.push(`${hop} ${value}`);
            return { status: 'sent', submissionAttempted: true };
        })
    });
    return { ...page, runtime, durableReads: readCount };
}

function createCountedStores(): { readonly stores: ALOutboundRuntimeStores<OutboundTestPayload>; readonly readCount: () => number; } {
    const stores = createDefaultOutboundTestStores(new InMemoryQueueBox(new Map()));
    let reads = 0;
    const admissionStore = new Proxy(stores.admissionStore, {
        get: (store, name) => {
            const member = Reflect.get(store, name, store);
            reads += String(name).startsWith('read') ? 1 : 0;
            return typeof member === 'function' ? member.bind(store) : member;
        }
    });
    return { stores: { ...stores, admissionStore }, readCount: () => reads };
}

function createRefusal({ id }: ALMessage, reason: ALNackReason): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `refusal-${id.msgId}`, ts: Date.now(), senderId: 'b', traceId: id.traceId },
        toTestALNackPayload({ msgId: id.msgId, fromPeerId: 'b', toPeerId: 'a', reason })
    );
}

function toReceipted(value: ALMessage): ALMessage {
    return { ...value, qos: { ...value.qos, ack: { algo: 'hop' } } };
}

function toPlan(msg: ALMessage, hops: readonly string[]): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'volatile',
        preparedMessages: hops.map((hop) => ({ hop, value: msg.route.resourceId }))
    };
}

/** Value `n` of its stream, `n` milliseconds newer than value 0. */
function createValue(n: number, stream = 'pose', text = ''): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: START_MS + n,
        senderId: 'a',
        route: { topicId: 'position', resourceId: `${n}`, contextId: 'room' },
        groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        typeId: 'position.frame.v1',
        resource: { text },
        options: {
            reliability: 'best-effort',
            ack: 'none',
            ttlMs: LIFETIME_MS,
            traceId: `${n}`,
            qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: stream } } }
        }
    });
}

/** What each copy ended with, as `value end`, in order. */
function readEnds(page: Page): readonly string[] {
    return page.settlements.flatMap((settled) =>
        settled.kind === 'attempt-settled' && !settled.willRetry
            ? [`${settled.traceId} ${settled.outcome}`]
            : settled.kind === 'expired'
            ? [`${settled.traceId} expired`]
            : []
    );
}
