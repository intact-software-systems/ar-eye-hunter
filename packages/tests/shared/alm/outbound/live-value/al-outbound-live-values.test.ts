import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundMessageRuntime,
    ALOutboundSettledSendResult
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AL_VOLATILE_SESSION_LIMITS, ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { createDefaultOutboundTestRuntime } from '../../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../../outbound-test-payload.ts';

const START_MS = Date.parse('2026-01-01T00:00:00Z');
const LIFETIME_MS = 1_000;
/** Past the next offer of a copy its channel did not take. */
const RETRIED_MS = 60;

type Signer = ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['signAdmittedMessage'];

interface PageInput {
    readonly neighbours: readonly string[];
    /** Absent, the page signs nothing. */
    readonly sign?: Signer;
    /** Absent, nothing is counted. */
    readonly budget?: ALVolatileSessionBudget;
}

interface Page {
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    /** What each channel took, in order, as `neighbour value`. */
    readonly sent: string[];
    /** The neighbours whose channel takes nothing. */
    readonly closed: Set<string>;
    readonly settlements: ALDeliverySettlement[];
}

beforeEach(() => {
    vi.useFakeTimers({ now: START_MS });
});

afterEach(() => {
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
        await sends[0];
        page.closed.clear();
        await vi.advanceTimersByTimeAsync(RETRIED_MS);

        expect(page.sent).toEqual(['b 2']);
        expect(readEnds(page)).toEqual(['1 superseded', '2 sent']);
    });

    it('reads sent, not superseded, when a newer one comes while its channel takes it', async () => {
        const page = openPage({ neighbours: ['b'] });

        await Promise.all([1, 2].map((n) => page.runtime.enqueueIfAbsent(createValue(n))));

        expect(page.sent).toEqual(['b 1', 'b 2']);
        expect(readEnds(page)).toEqual(['1 sent', '2 sent']);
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

        await page.runtime[call](value.id.msgId, value.id.traceId);
        page.closed.clear();
        await vi.advanceTimersByTimeAsync(LIFETIME_MS);

        expect(page.sent).toEqual([]);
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
        const receipted: ALMessage = { ...value, qos: { ...value.qos, ack: { algo: 'hop' } } };

        await page.runtime.enqueueIfAbsent(receipted);

        expect(await page.runtime.hasAdmitted(receipted.id.msgId, toPlan(receipted, []))).toBe(true);
    });
});

function openPage({ neighbours, sign, budget }: PageInput): Page {
    const page = { sent: [] as string[], closed: new Set<string>(), settlements: [] as ALDeliverySettlement[] };
    const runtime = createDefaultOutboundTestRuntime({
        carrier: 'rtc',
        volatileStores: createVolatileALOutboundRuntimeStores({ decodePrepared: decodeOutboundTestPayload }, createVolatileALOutboundMemory({}, budget)),
        settlements: (settlement) => page.settlements.push(settlement),
        planOutgoingMessage: (message) => toPlan(message, neighbours),
        signAdmittedMessage: sign,
        liveValueCarrier: { timers: createDefaultTimers(), toHopPeerId: (prepared) => prepared.hop! },
        sendPreparedMessage: async ({ hop, value }): Promise<ALOutboundSettledSendResult> => {
            if (page.closed.has(hop!)) {
                return { status: 'not-ready', submissionAttempted: false, retryAfterMs: 50 };
            }
            page.sent.push(`${hop} ${value}`);
            return { status: 'sent', submissionAttempted: true };
        }
    });
    return { ...page, runtime };
}

function toPlan(msg: ALMessage, hops: readonly string[]): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'volatile',
        preparedMessages: hops.map((hop) => ({ hop, value: msg.route.resourceId })),
        persistImmediately: false
    };
}

/** Value `n` of its stream, `n` milliseconds newer than value 0. */
function createValue(n: number, stream = 'pose'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: START_MS + n,
        senderId: 'a',
        route: { topicId: 'position', resourceId: `${n}`, contextId: 'room' },
        groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        typeId: 'position.frame.v1',
        resource: {},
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
