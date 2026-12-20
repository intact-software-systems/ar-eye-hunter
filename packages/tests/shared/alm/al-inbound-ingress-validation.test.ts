import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionMemoryState
} from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALInboundAdmissionStore, type ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { toTestALAckPayload } from '../../al-control-test-payloads.ts';

interface InboundIngressFixture {
    readonly runtime: ALInboundMessageRuntime;
    readonly admissionStore: ALInboundAdmissionStore;
    readonly delivered: readonly string[];
    readonly controls: readonly ALMessage[];
    readonly state: ALAdmissionMemoryState;
}

describe('AL inbound canonical validation', () => {
    it('bounds retained ordered message bytes and admits the rejected identity when capacity becomes available', async () => {
        const fixture = createFixture('rtc');
        const base = directMessage();
        const payload = { typeId: 'text', resource: JSON.stringify('x'.repeat(60_000)) };
        try {
            for (let seq = 2; seq <= 18; seq++) {
                const result = await fixture.runtime.admitIncomingMessage({
                    ...base,
                    id: { ...base.id, msgId: `message-${seq}` },
                    payload,
                    route: { ...base.route, resourceId: `message-${seq}` },
                    ordering: { orderingKey: 'ordered', seq }
                }, { kind: 'rtc-peer', peerId: 'sender' });
                expect(result.right?.kind).toBe('admitted');
            }
            const overflow = {
                ...base,
                id: { ...base.id, msgId: 'message-19' },
                payload,
                route: { ...base.route, resourceId: 'message-19' },
                ordering: { orderingKey: 'ordered', seq: 19 }
            };
            const rejected = await fixture.runtime.admitIncomingMessage(overflow, { kind: 'rtc-peer', peerId: 'sender' });
            expect(rejected.right?.kind).toBe('resync-required');
            const repeated = await fixture.runtime.admitIncomingMessage(overflow, { kind: 'rtc-peer', peerId: 'sender' });
            expect(repeated.right?.kind).toBe('resync-required');
            expect(fixture.delivered).toEqual([]);
            await fixture.runtime.admitIncomingMessage({
                ...base,
                ordering: { orderingKey: 'ordered', seq: 1 }
            }, { kind: 'rtc-peer', peerId: 'sender' });
            const trackKey = toALOrderingTrackKey({ ...base, ordering: { orderingKey: 'ordered', seq: 2 } })!;
            await expect.poll(async () => {
                return (await fixture.admissionStore.readOrderedDelivery(trackKey, 3, 'addressed')).completedThrough;
            }, { timeout: 4_000 }).toBeGreaterThanOrEqual(2);
            const retried = await fixture.runtime.admitIncomingMessage(overflow, { kind: 'rtc-peer', peerId: 'sender' });
            expect(retried.right?.kind).toBe('admitted');
            expect(fixture.delivered).toContain('message');
        }
        finally {
            await fixture.runtime.dispose();
        }
    });

    it('does not create receipt history or repair work for an untracked control', async () => {
        const fixture = createFixture('rtc');
        const nowMs = Date.now();
        const control = newALAckControlMessage(
            { v: 4, msgId: 'receipt', senderId: 'sender', ts: nowMs, traceId: 'trace-al-inbound-ingress-validation' },
            toTestALAckPayload({
                ackedMsgId: 'unknown',
                originPeerId: 'receiver',
                logicalRecipientPeerId: 'sender',
                fromPeerId: 'sender',
                toPeerId: 'receiver',
                status: 'delivered',
                observedAtEpochMs: nowMs,
                carrier: 'rtc'
            })
        );
        try {
            for (let attempt = 0; attempt < 3; attempt++) {
                const result = await fixture.runtime.admitIncomingMessage(control, { kind: 'rtc-peer', peerId: 'sender' });
                expect(result.right).toEqual({ kind: 'control', handled: false });
            }
            expect(fixture.state.data.size).toBe(0);
            expect(fixture.delivered).toEqual([]);
            expect(fixture.controls).toEqual([]);
        }
        finally {
            await fixture.runtime.dispose();
        }
    });

    it('rejects unsupported control types before application dispatch or admission', async () => {
        const fixture = createFixture('rtc');
        try {
            const result = await fixture.runtime.admitIncomingMessage({
                ...directMessage(),
                payload: { typeId: 'al.control.future.v5', resource: '{}' }
            }, { kind: 'rtc-peer', peerId: 'sender' });
            expect(result.left?.code).toBe('unsupported');
            expect(fixture.state.data.size).toBe(0);
            expect(fixture.delivered).toEqual([]);
        }
        finally {
            await fixture.runtime.dispose();
        }
    });

    it('rejects a forged direct RTC origin without reserving its identity', async () => {
        const fixture = createFixture('rtc');
        const message = directMessage();
        try {
            const rejected = await fixture.runtime.admitIncomingMessage(message, { kind: 'rtc-peer', peerId: 'forger' });
            expect(rejected.left?.code).toBe('unauthorized');
            expect(fixture.delivered).toEqual([]);
            expect(fixture.controls).toEqual([]);
            const accepted = await fixture.runtime.admitIncomingMessage(message, { kind: 'rtc-peer', peerId: 'sender' });
            expect(accepted.right?.kind).toBe('admitted');
            await expect.poll(() => fixture.delivered).toEqual(['message']);
        }
        finally {
            await fixture.runtime.dispose();
        }
    });

    it('rejects malformed and oversized envelopes as values without dispatching work', async () => {
        const fixture = createFixture('rtc');
        try {
            const malformed = await fixture.runtime.admitIncomingMessage({}, { kind: 'rtc-peer', peerId: 'sender' });
            const oversized = await fixture.runtime.admitIncomingMessage({
                ...directMessage(),
                payload: { typeId: 'text', resource: JSON.stringify('a'.repeat(65_536)) }
            }, { kind: 'rtc-peer', peerId: 'sender' });
            expect(malformed.left?.code).toBe('malformed');
            expect(oversized.left?.code).toBe('oversized');
            expect(fixture.delivered).toEqual([]);
            expect(fixture.controls).toEqual([]);
        }
        finally {
            await fixture.runtime.dispose();
        }
    });

    it('preserves the logical sender on an explicitly trusted server relay', async () => {
        const fixture = createFixture('ws');
        try {
            const result = await fixture.runtime.admitIncomingMessage(directMessage(), { kind: 'trusted-server' });
            expect(result.right?.kind).toBe('admitted');
            await expect.poll(() => fixture.delivered).toEqual(['message']);
        }
        finally {
            await fixture.runtime.dispose();
        }
    });

    it('returns a resynchronization result for an excessive gap without poisoning later admission', async () => {
        const fixture = createFixture('rtc');
        const message = directMessage();
        try {
            const outside = await fixture.runtime.admitIncomingMessage({
                ...message,
                ordering: { orderingKey: 'ordered', seq: Number.MAX_SAFE_INTEGER }
            }, { kind: 'rtc-peer', peerId: 'sender' });
            expect(outside.right?.kind).toBe('resync-required');
            expect(fixture.delivered).toEqual([]);
            const corrected = await fixture.runtime.admitIncomingMessage({
                ...message,
                ordering: { orderingKey: 'ordered', seq: 1 }
            }, { kind: 'rtc-peer', peerId: 'sender' });
            expect(corrected.right?.kind).toBe('admitted');
            await expect.poll(() => fixture.delivered).toEqual(['message']);
        }
        finally {
            await fixture.runtime.dispose();
        }
    });
});

function directMessage(): ALMessage {
    return {
        id: { v: 4, msgId: 'message', senderId: 'sender', ts: Date.now(), traceId: 'trace-al-inbound-ingress-validation' },
        route: { topicId: 'chat', resourceId: 'message', contextId: 'room' },
        targets: { mode: 'unicast', toPeerId: 'receiver' },
        delivery: { reliability: 'best-effort', ack: 'none' },
        payload: { typeId: 'text', resource: '"hello"' }
    };
}

function createFixture(carrier: ALDeliveryCarrier): InboundIngressFixture {
    const delivered: string[] = [];
    const controls: ALMessage[] = [];
    const state = createInMemoryALAdmissionState();
    const admissionStore = createALInboundAdmissionStore({
        nowMs: Date.now,
        namespace: 'ingress-test',
        backend: new InMemoryAdmissionBackend(state, Date.now),
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const runtime = new ALInboundMessageRuntime({
        onOrderingSkip: () => {},
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver: 'addressed',
        carrier,
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            stores: { admissionStore, workQueue: state.workQueue },
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        }),

        planIncomingMessage: (message, source, observations) =>
            planALMessageHandling(message, {
                ...observations,
                selfPeerId: 'receiver',
                fromPeerId: source.kind === 'trusted-server' ? message.id.senderId : source.peerId
            }),
        dispatchInboxEntry: async (entry) => {
            delivered.push(decodePersistedALMessage(entry.resource).id.msgId);
        },
        sendControlMessages: async (messages) => {
            controls.push(...messages);
        },
        diagnostics: undefined
    });
    return { runtime, admissionStore, delivered, controls, state };
}
