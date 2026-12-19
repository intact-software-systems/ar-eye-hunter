import { Temporal } from '@js-temporal/polyfill';
import {
    expect,
    it,
    onTestFinished,
    vi,
    type Mock
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { planALMessageHandling, type ALMessageHandlingPlan } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALInboundPlanner } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { ALInboundAdmittedDelivery, type ALInboundDeliveryObservation } from '@shared/alm/inbound/al-inbound-admitted-delivery.ts';
import { toALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import type { ALInboundOrderedDeliveryRead } from '@shared/alm/inbound/al-inbound-durable-effect-store.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import {
    computeALInboundWorkEntry,
    decodeALInboundWorkEntry,
    type ALPersistedInboundEffect
} from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createInboundTestMessage,
    createInboundTestOrderedDelivery,
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_HELD_CLAIM,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    planInboundTestMessage,
    readInboundTestAdmission
} from '../inbound-runtime-test-fixture.ts';

interface DispatchFixtureInput {
    readonly returned: 'completed' | 'retry' | Error;
    readonly canDispatch: boolean;
    readonly sinkThrows: boolean;
    readonly observeSignalQueue?: boolean;
    /** Absent plans every copy as the policy does. */
    readonly planIncomingMessage?: ALInboundPlanner;
}

interface DispatchFixture {
    readonly delivery: ALInboundAdmittedDelivery;
    readonly canDispatchMessage: Mock<() => boolean>;
    readonly resources: ALInboundMessageRuntime.Resources;
    readonly calls: readonly string[];
    readonly events: readonly ALInboundRuntimeDiagnosticsEvent[];
}

interface ObservedDispatch {
    readonly effect: ALPersistedInboundEffect;
    readonly observed: ALInboundDeliveryObservation;
}

interface DispatchResultScenario {
    readonly returned: 'completed' | 'retry';
    readonly canDispatch: boolean;
    readonly disposition: string;
    readonly calls: readonly string[];
}

interface OrderedDispatchScenario {
    readonly outcome: 'completed' | 'retry';
    readonly completedThrough: number;
    readonly predecessor: ALInboundOrderedDeliveryRead['predecessor'];
    readonly disposition: string;
}

/** What a delivery that completed a message on no ordering track answers. */
const COMPLETED_OFF_TRACK = { kind: 'completed', position: undefined };

function createDispatchFixture(input: DispatchFixtureInput): DispatchFixture {
    const events: ALInboundRuntimeDiagnosticsEvent[] = [];
    const calls: string[] = [];
    const canDispatchMessage = vi.fn(() => input.canDispatch);
    const resources = createDefaultALInboundRuntimeResources({
        selfPeerId: 'receiver',
        nowMs: () => 100,
        queueEngine: new InboxOutboxEngine(),
        toInboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'inbox', Temporal.Now.instant())
    });
    const delivery = new ALInboundAdmittedDelivery({
        receiptProofs: { kind: 'carrier-authenticated' },
        ...resources,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        lane: 'durable',
        effectWorkerId: 'worker',
        orderingObserver: 'addressed',
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        conversationLook: {
            noteNotice: () => undefined,
            noteDelivered: () => undefined
        },
        planIncomingMessage: input.planIncomingMessage ??
            ((msg) => planALMessageHandling(msg, { selfPeerId: 'receiver', nowMs: 100 })),
        canDispatchMessage,
        forwardMessage: async () => {
            calls.push('forward');
        },
        dispatchInboxEntry: async () => {
            calls.push('port');
            if (input.returned instanceof Error) {
                throw input.returned;
            }
            return input.returned;
        },
        diagnostics: Object.assign((event: ALInboundRuntimeDiagnosticsEvent) => {
            events.push(event);
            if (input.sinkThrows) {
                throw new Error('private diagnostic failure');
            }
        }, { queueTimingTypeId: input.observeSignalQueue ? 'rtc-signaling' : undefined })
    });
    onTestFinished(() => delivery.dispose());
    return { delivery, resources, calls, events, canDispatchMessage };
}

function createObservedDispatch(planChange: (plan: ALMessageHandlingPlan) => ALMessageHandlingPlan, ordered = false): ObservedDispatch {
    const msg = createDispatchedMessage(ordered);
    return {
        effect: toDispatchEffect({ kind: 'dispatch-local', message: toALInboundMessageReference(msg) }),
        observed: { msg, source: { kind: 'trusted-server' as const }, plan: planChange(planALMessageHandling(msg, { selfPeerId: 'receiver', nowMs: 100 })) }
    };
}

function createDispatchedMessage(ordered: boolean): ALMessage {
    const original = createInboundTestMessage({ msgId: 'signal', seq: ordered ? 1 : undefined, traceId: 'trace-signal' });
    return { ...original, payload: { ...original.payload, typeId: 'rtc-signaling' } };
}

function toDispatchEffect(
    payload: ALPersistedInboundEffect['payload'],
    effectId = 'dispatch:sender:signal'
): ALPersistedInboundEffect {
    const written = computeALInboundWorkEntry({
        signsForRecipient: false,
        namespace: 'al-inbound-runtime',
        effectId,
        payload,
        observedAtMs: 0,
        expireAtTimestamp: 1000,
        carrier: 'ws'
    });
    return decodeALInboundWorkEntry(written.entry, 'al-inbound-runtime');
}

/**
 * Stands in for the room's verdict on a relay that has left: a copy this session admitted before is planned as the room
 * authorized it, delivered here and forwarded to a child; any other is refused, as the room refuses the relay's edge.
 */
const planAdmittedCopyOnly: ALInboundPlanner = (msg, _source, observations) => {
    const plan = planALMessageHandling(msg, { selfPeerId: 'receiver', nowMs: 100 });
    if (observations.copy === 'admitted') {
        return { ...plan, forwarding: { enabled: true, persist: false, nextHopPeerIds: ['child'] } };
    }
    return {
        ...plan,
        dropReason: 'unauthorized',
        dropReasonCode: 'unauthorized',
        localDelivery: { enabled: false, persist: false, deferred: false },
        forwarding: { enabled: false, persist: false, nextHopPeerIds: [] }
    };
};

/** The message admitted through the store, so its owner row exists, and the row of `kind` that runs its delivery. */
async function admitStoredCopy(
    fixture: DispatchFixture,
    kind: 'dispatch-local' | 'forward-message'
): Promise<ALPersistedInboundEffect> {
    const msg = createDispatchedMessage(false);
    const { admissionStore } = fixture.resources;
    expect(await admissionStore.commitBundle(await readInboundTestAdmission(admissionStore, msg))).toBe('committed');
    const message = toALInboundMessageReference(msg);
    return toDispatchEffect(
        kind === 'dispatch-local' ? { kind, message } : { kind, message, fromPeerId: INBOUND_TEST_SENDER_PEER_ID }
    );
}

it.each(
    [
        ['disabled', 'local-disabled', (plan: ALMessageHandlingPlan) => ({ ...plan, localDelivery: { ...plan.localDelivery, enabled: false } })],
        ['dropped', 'plan-dropped', (plan: ALMessageHandlingPlan) => ({ ...plan, dropReason: 'private reason' })]
    ] as const
)('distinguishes completed %s work from an actual dispatch call', async (_name, disposition, planChange) => {
    const fixture = createDispatchFixture({ returned: 'completed', canDispatch: true, sinkThrows: false });
    const { effect, observed } = createObservedDispatch(planChange);
    expect(await fixture.delivery.deliver(effect, observed, INBOUND_TEST_HELD_CLAIM)).toEqual(COMPLETED_OFF_TRACK);
    expect(fixture.calls).toEqual([]);
    expect(fixture.events).toEqual([{
        kind: 'dispatch-decision',
        lane: 'durable',
        workerId: 'worker',
        effectId: 'dispatch:sender:signal',
        msgId: 'signal',
        typeId: 'rtc-signaling',
        carrier: 'ws',
        attempts: 0,
        atEpochMs: 100,
        disposition,
        traceId: 'trace-signal',
        corrId: 'signal'
    }]);
});

// A dispatch that waits (no consumer yet, a predecessor still being delivered, an overload defer) while the relay it
// arrived through leaves: the copy was admitted, so its delivery does not judge that hop again.
it.each(['eligibility read', 'claim that carries no observation'] as const)(
    'hands the application a copy this session admitted, after its %s, though the hop it arrived over is refused now',
    async (path) => {
        const fixture = createDispatchFixture({ returned: 'completed', canDispatch: true, sinkThrows: false, planIncomingMessage: planAdmittedCopyOnly });
        const effect = await admitStoredCopy(fixture, 'dispatch-local');
        const observed = path === 'eligibility read' ? (await fixture.delivery.readReadiness(effect, 100)).observed : undefined;

        expect(await fixture.delivery.deliver(effect, observed, INBOUND_TEST_HELD_CLAIM)).toEqual(COMPLETED_OFF_TRACK);
        expect(fixture.calls).toEqual(['port']);
        expect(fixture.events).toMatchObject([{ kind: 'dispatch-decision', msgId: 'signal', disposition: 'port-returned' }]);
    }
);

it.each(['eligibility read', 'claim that carries no observation'] as const)(
    'does not forward, after its %s, a copy whose arrival hop is refused now',
    async (path) => {
        const fixture = createDispatchFixture({ returned: 'completed', canDispatch: true, sinkThrows: false, planIncomingMessage: planAdmittedCopyOnly });
        const effect = await admitStoredCopy(fixture, 'forward-message');
        const observed = path === 'eligibility read' ? (await fixture.delivery.readReadiness(effect, 100)).observed : undefined;

        expect(await fixture.delivery.deliver(effect, observed, INBOUND_TEST_HELD_CLAIM)).toEqual(COMPLETED_OFF_TRACK);
        expect(fixture.calls).toEqual([]);
    }
);

/**
 * The release row of `held`, buffered behind 1, once 1 has completed: the row a release completes when its plan hands the
 * application nothing.
 */
async function createReleasableEffect(fixture: DispatchFixture, held: ALMessage): Promise<ALPersistedInboundEffect> {
    const { admissionStore } = fixture.resources;
    const predecessor = createInboundTestMessage({ msgId: 'predecessor', seq: 1 });
    for (const msg of [held, predecessor]) {
        expect(await admissionStore.commitBundle(await readInboundTestAdmission(admissionStore, msg))).toBe('committed');
    }
    expect(await createInboundTestOrderedDelivery(admissionStore).complete(predecessor, 'delivered', 0)).toMatchObject({ kind: 'completed' });
    const trackKey = toALOrderingTrackKey(held)!;
    const slot = await admissionStore.readBufferedRelease({ trackKey, seq: 2, nowMs: 100 });
    return toDispatchEffect({ kind: 'release-buffered', trackKey, seq: 2 }, slot!.snapshot.delivery!.effectId);
}

it.each(
    [
        ['disabled', 'local-disabled', (plan: ALMessageHandlingPlan) => ({ ...plan, localDelivery: { ...plan.localDelivery, enabled: false } })],
        ['dropped', 'plan-dropped', (plan: ALMessageHandlingPlan) => ({ ...plan, dropReason: 'private reason' })]
    ] as const
)('states the decision of a release that completes its %s message, naming the message it read', async (_name, disposition, planChange) => {
    const fixture = createDispatchFixture({
        returned: 'completed',
        canDispatch: true,
        sinkThrows: false,
        planIncomingMessage: (msg, source, observations) => planChange(planInboundTestMessage(msg, source, observations))
    });
    const held = createInboundTestMessage({ msgId: 'held', seq: 2, traceId: 'trace-held' });
    const effect = await createReleasableEffect(fixture, held);

    expect(await fixture.delivery.deliver(effect, undefined, INBOUND_TEST_HELD_CLAIM)).toMatchObject({ kind: 'completed' });
    expect(fixture.calls).toEqual([]);
    expect(fixture.events).toEqual([{
        kind: 'dispatch-decision',
        lane: 'durable',
        workerId: 'worker',
        effectId: effect.effectId,
        msgId: 'held',
        typeId: held.payload.typeId,
        carrier: 'ws',
        attempts: 0,
        atEpochMs: 100,
        disposition,
        traceId: 'trace-held',
        corrId: 'held'
    }]);
});

it('names no trace for a decision made before the stored message was read', async () => {
    const fixture = createDispatchFixture({ returned: 'completed', canDispatch: true, sinkThrows: false });
    const { effect } = createObservedDispatch((plan) => plan);
    fixture.delivery.dispose();

    expect(await fixture.delivery.deliver(effect, undefined, INBOUND_TEST_HELD_CLAIM)).toBe('retry');
    expect(fixture.events).toEqual([{
        kind: 'dispatch-decision',
        lane: 'durable',
        workerId: 'worker',
        effectId: 'dispatch:sender:signal',
        msgId: 'signal',
        typeId: null,
        carrier: 'ws',
        attempts: 0,
        atEpochMs: 100,
        disposition: 'shutdown',
        traceId: null,
        corrId: null
    }]);
});

it('types the trace and correlation of a decision as present together or null together', () => {
    const decision = {
        kind: 'dispatch-decision',
        lane: 'durable',
        workerId: 'worker',
        effectId: 'dispatch:sender:signal',
        msgId: 'signal',
        typeId: null,
        carrier: 'ws',
        attempts: 0,
        atEpochMs: 100,
        disposition: 'shutdown'
    } as const;
    const traced: ALInboundRuntimeDiagnosticsEvent = { ...decision, traceId: 'trace-signal', corrId: 'signal' };
    const untraced: ALInboundRuntimeDiagnosticsEvent = { ...decision, traceId: null, corrId: null };
    // @ts-expect-error A trace without its correlation is no decision a producer states.
    const halfTraced: ALInboundRuntimeDiagnosticsEvent = { ...decision, traceId: 'trace-signal', corrId: null };

    expect([traced, untraced, halfTraced].map((event) => event.kind)).toEqual(Array(3).fill('dispatch-decision'));
});

it.each<DispatchResultScenario>(
    [
        { returned: 'completed', canDispatch: true, disposition: 'port-returned', calls: ['port'] },
        { returned: 'retry', canDispatch: true, disposition: 'port-retry', calls: ['port'] },
        { returned: 'completed', canDispatch: false, disposition: 'consumer-unavailable', calls: [] }
    ]
)('records $returned with readiness $canDispatch without inferring a selected consumer', async ({ returned, canDispatch, disposition, calls }) => {
    const fixture = createDispatchFixture({ returned, canDispatch, sinkThrows: false });
    const { effect, observed } = createObservedDispatch((plan) => plan);
    expect(await fixture.delivery.deliver(effect, observed, INBOUND_TEST_HELD_CLAIM)).toEqual(
        canDispatch && returned === 'completed' ? COMPLETED_OFF_TRACK : 'retry'
    );
    expect(fixture.calls).toEqual(calls);
    expect(fixture.events).toMatchObject([{ kind: 'dispatch-decision', disposition, msgId: 'signal' }]);
});

it('preserves a thrown port error even when the diagnostic sink throws', async () => {
    const original = new Error('private original error');
    const fixture = createDispatchFixture({ returned: original, canDispatch: true, sinkThrows: true });
    const { effect, observed } = createObservedDispatch((plan) => plan);
    await expect(fixture.delivery.deliver(effect, observed, INBOUND_TEST_HELD_CLAIM)).rejects.toBe(original);
    expect(fixture.calls).toEqual(['port']);
    expect(fixture.events).toMatchObject([{ disposition: 'port-threw' }]);
    expect(JSON.stringify(fixture.events)).not.toContain('private');
});

// An ordered dispatch whose track already moved past its message hands nothing to the port and answers the position
// its read found (3, past the message's own sequence 1), which a later delivery is handed on from.
it.each<OrderedDispatchScenario>([
    { outcome: 'completed', completedThrough: 3, predecessor: undefined, disposition: 'ordering-completed' },
    { outcome: 'retry', completedThrough: 0, predecessor: { kind: 'effect' }, disposition: 'ordering-retry' }
])(
    'records ordered $outcome without invoking the port',
    async ({ outcome, completedThrough, predecessor, disposition }) => {
        const fixture = createDispatchFixture({ returned: 'completed', canDispatch: true, sinkThrows: false });
        vi.spyOn(fixture.resources.admissionStore, 'readOrderedDelivery').mockResolvedValue({ completedThrough, predecessor });
        const { effect, observed } = createObservedDispatch((plan) => plan, true);
        expect(await fixture.delivery.deliver(effect, observed, INBOUND_TEST_HELD_CLAIM)).toEqual(
            outcome === 'retry'
                ? 'retry'
                : { kind: 'completed', position: { trackKey: toALOrderingTrackKey(observed.msg), completedThrough } }
        );
        expect(fixture.calls).toEqual([]);
        expect(fixture.events).toMatchObject([{ disposition }]);
    }
);

it('identifies a claimed, expired local copy before any port receives it', async () => {
    const fixture = createDispatchFixture({ returned: 'completed', canDispatch: true, sinkThrows: true, observeSignalQueue: true });
    const { effect, observed } = createObservedDispatch((plan) => plan);
    const expired = { ...effect, expireAtTimestamp: 100, deliverableUntilMs: 100 };
    await expect(fixture.delivery.deliver(expired, observed, INBOUND_TEST_HELD_CLAIM)).rejects.toThrow(
        'Inbound work expired before delivery'
    );
    expect(fixture.events.filter((event) => event.kind === 'queue-timing')).toMatchObject([
        { stage: 'dequeued', msgId: 'signal', traceId: 'trace-signal', queueAgeMs: 100, expiresAtMs: 100 },
        { stage: 'expired', msgId: 'signal', traceId: 'trace-signal', queueAgeMs: 100, expiresAtMs: 100 }
    ]);
    expect(fixture.calls).toEqual([]);
});

// The review's M2: a session keeps its delivery row a claim past the copy's lifetime; the timing names the lifetime.
it('reports when the copy expires, not when a session\'s longer kept row ends', async () => {
    const fixture = createDispatchFixture({ returned: 'completed', canDispatch: true, sinkThrows: false, observeSignalQueue: true });
    const { effect, observed } = createObservedDispatch((plan) => ({ ...plan, dropReasonCode: 'not-yet-in-sync' }));
    const kept = { ...effect, expireAtTimestamp: effect.deliverableUntilMs + 10_000 };
    expect(await fixture.delivery.deliver(kept, observed, INBOUND_TEST_HELD_CLAIM)).toBe('retry');
    expect(fixture.events.flatMap((event) => event.kind === 'queue-timing' ? [[event.stage, event.expiresAtMs]] : []))
        .toEqual([['dequeued', effect.deliverableUntilMs], ['plan-retry', effect.deliverableUntilMs]]);
});

it('records a plan retry before any port call', async () => {
    const fixture = createDispatchFixture({ returned: 'completed', canDispatch: true, sinkThrows: false });
    const { effect, observed } = createObservedDispatch((plan) => ({ ...plan, dropReasonCode: 'not-yet-in-sync' }));
    expect(await fixture.delivery.deliver(effect, observed, INBOUND_TEST_HELD_CLAIM)).toBe('retry');
    expect(fixture.calls).toEqual([]);
    expect(fixture.events).toMatchObject([{ disposition: 'plan-retry' }]);
});

it('keeps shutdown and expiry ahead of dispatch and preserves their original outcomes', async () => {
    const fixture = createDispatchFixture({ returned: 'completed', canDispatch: true, sinkThrows: true });
    const { effect, observed } = createObservedDispatch((plan) => plan);
    await expect(fixture.delivery.deliver({ ...effect, expireAtTimestamp: 100 }, observed, INBOUND_TEST_HELD_CLAIM)).rejects.toThrow(
        'Inbound work expired before delivery'
    );
    fixture.delivery.dispose();
    expect(await fixture.delivery.deliver(effect, observed, INBOUND_TEST_HELD_CLAIM)).toBe('retry');
    expect(fixture.calls).toEqual([]);
    expect(fixture.events).toMatchObject([{ disposition: 'expired' }, { disposition: 'shutdown' }]);
});

it('leaves ordered completion after the port even when supplemental diagnostics fail', async () => {
    const fixture = createDispatchFixture({ returned: 'completed', canDispatch: true, sinkThrows: true });
    const { effect, observed } = createObservedDispatch((plan) => plan);
    expect(await fixture.delivery.deliver(effect, observed, INBOUND_TEST_HELD_CLAIM)).toEqual(COMPLETED_OFF_TRACK);
    expect(fixture.calls).toEqual(['port']);
    expect(fixture.events).toMatchObject([{ disposition: 'port-returned' }]);
});

it('keeps the actual durable and volatile worker identities separate across concurrent lanes', async () => {
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        effectWorkerId: 'worker',
        stores: createInboundTestStores({ namespace: 'durable', storage: 'memory', observer: createPassThroughIndexedDbOperationObserver() }),
        volatileStores: createVolatileALInboundRuntimeStores({ namespace: 'volatile' }, undefined)
    });
    await fixture.runtime.ready();
    await Promise.all([
        fixture.runtime.admitIncomingMessage(createInboundTestMessage({ msgId: 'durable', durability: 'local-inbox' }), INBOUND_TEST_SOURCE),
        fixture.runtime.admitIncomingMessage(createInboundTestMessage({ msgId: 'volatile', durability: 'volatile' }), INBOUND_TEST_SOURCE)
    ]);
    await expect.poll(() => fixture.delivered.length).toBe(2);
    const decisions = fixture.diagnostics.filter((event) => event.kind === 'dispatch-decision');
    expect(decisions).toHaveLength(2);
    expect(decisions).toEqual(expect.arrayContaining([
        expect.objectContaining({ msgId: 'durable', lane: 'durable', workerId: 'worker', carrier: 'ws', attempts: 1, disposition: 'port-returned' }),
        expect.objectContaining({ msgId: 'volatile', lane: 'volatile', workerId: 'worker/volatile', carrier: 'ws', attempts: 1, disposition: 'port-returned' })
    ]));
});

it.each([false, true])('preserves readiness callback disposal when the callback returns %s', async (ready) => {
    const fixture = createDispatchFixture({ returned: 'completed', canDispatch: true, sinkThrows: false });
    fixture.canDispatchMessage.mockImplementation(() => {
        fixture.delivery.dispose();
        return ready;
    });
    const { effect, observed } = createObservedDispatch((plan) => plan);

    expect(await fixture.delivery.deliver(effect, observed, INBOUND_TEST_HELD_CLAIM)).toEqual(ready ? COMPLETED_OFF_TRACK : 'retry');
    expect(fixture.canDispatchMessage).toHaveBeenCalledTimes(1);
    expect(fixture.calls).toEqual(ready ? ['port'] : []);
    expect(fixture.events).toMatchObject([{ disposition: ready ? 'port-returned' : 'shutdown' }]);
});
