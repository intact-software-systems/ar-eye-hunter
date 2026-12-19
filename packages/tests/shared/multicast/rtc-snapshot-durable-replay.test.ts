import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { createDefaultInMemoryALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALInboundPlanner } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { ALInboundMessageRuntime, type ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { computeRtcRoomSnapshotAdmission, toRtcRoomSnapshotHandlingPlan } from '@shared/multicast/room-authority/rtc-room-snapshot-admission.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';

interface ReplayObservedState {
    snapshot: GroupSnapshot | undefined;
    overloaded: boolean;
}

interface ReplayFixture {
    readonly runtime: ALInboundMessageRuntime;
    readonly stores: ALInboundRuntimeStores;
    readonly engine: InboxOutboxEngine;
    readonly observed: ReplayObservedState;
    readonly planner: ALInboundPlanner;
    readonly delivered: string[];
    /** What the app heard, in order: each delivery, and each skip the session told it. */
    readonly heard: string[];
    readonly forwarded: string[];
    readonly controls: ALMessage[];
}

interface ReplayMessageInput {
    readonly seq: number;
    readonly versioned: boolean;
    readonly acknowledge: boolean;
    readonly persist?: boolean;
}

describe('RTC admitted-message consumption', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each(['snapshot', 'congestion'] as const)(
        'retries durable delivery and forwarding after %s changes between admission and consumption',
        async (fault) => {
            const fixture = createReplayFixture(true);
            const commit = fixture.stores.admissionStore.commitBundle.bind(fixture.stores.admissionStore);
            vi.spyOn(fixture.stores.admissionStore, 'commitBundle').mockImplementationOnce(async (bundle) => {
                const result = await commit(bundle);
                if (fault === 'snapshot') {
                    fixture.observed.snapshot = undefined;
                }
                else {
                    fixture.observed.overloaded = true;
                }
                return result;
            });
            const message = createMessage({ seq: 1, versioned: true, acknowledge: false });
            try {
                await fixture.runtime.admitIncomingMessage(message, { kind: 'rtc-peer', peerId: 'sender' });
                expect(fixture.delivered).toEqual([]);
                expect(fixture.forwarded).toEqual([]);

                fixture.observed.snapshot = createCurrentSnapshot();
                fixture.observed.overloaded = false;
                await fixture.engine.runOnce();
                await expect.poll(async () => {
                    await fixture.engine.runOnce();
                    return fixture.delivered;
                }).toEqual([message.id.msgId]);
                await expect.poll(async () => {
                    await fixture.engine.runOnce();
                    return fixture.forwarded;
                }).toEqual([message.id.msgId]);
                expect(fixture.forwarded).toEqual([message.id.msgId]);
                await fixture.runtime.admitIncomingMessage(message, { kind: 'rtc-peer', peerId: 'sender' });
                expect(fixture.delivered).toEqual([message.id.msgId]);
            }
            finally {
                await fixture.runtime.dispose();
            }
        }
    );

    it('retains a buffered message and withholds its ACK until its snapshot catches up', async () => {
        const fixture = createReplayFixture(false);
        const second = createMessage({ seq: 2, versioned: true, acknowledge: true });
        const first = createMessage({ seq: 1, versioned: false, acknowledge: true });
        const trackKey = toALOrderingTrackKey(second);
        if (!trackKey) {
            throw new Error('Ordered message must have an ordering track.');
        }
        try {
            await fixture.runtime.admitIncomingMessage(second, { kind: 'rtc-peer', peerId: 'sender' });
            fixture.observed.snapshot = { ...createCurrentSnapshot(), group: { ...createCurrentSnapshot().group, snapshotVersion: 4 } };
            await fixture.runtime.admitIncomingMessage(first, { kind: 'rtc-peer', peerId: 'sender' });
            await expect.poll(async () => {
                await fixture.engine.runOnce();
                return fixture.delivered;
            }).toEqual([first.id.msgId]);
            expect(await fixture.stores.admissionStore.readBufferedRelease({ trackKey, seq: 2, nowMs: Date.now() })).toBeDefined();
            expect(acknowledgedIds(fixture.controls)).not.toContain(second.id.msgId);

            fixture.observed.snapshot = createCurrentSnapshot();
            await fixture.engine.runOnce();
            await expect.poll(async () => {
                await fixture.engine.runOnce();
                return fixture.delivered;
            }).toEqual([first.id.msgId, second.id.msgId]);
            await expect.poll(async () => {
                await fixture.engine.runOnce();
                return acknowledgedIds(fixture.controls);
            }).toContain(second.id.msgId);
            expect(await fixture.stores.admissionStore.readBufferedRelease({ trackKey, seq: 2, nowMs: Date.now() })).toBeUndefined();
        }
        finally {
            await fixture.runtime.dispose();
        }
    });

    it('keeps a newly received successor behind an admitted predecessor awaiting snapshot recovery', async () => {
        const fixture = createReplayFixture(false);
        const first = createMessage({ seq: 1, versioned: true, acknowledge: false });
        const second = createMessage({ seq: 2, versioned: true, acknowledge: false });
        const commit = fixture.stores.admissionStore.commitBundle.bind(fixture.stores.admissionStore);
        const clearSnapshotAfterCommit = vi.spyOn(fixture.stores.admissionStore, 'commitBundle').mockImplementation(async (bundle) => {
            const result = await commit(bundle);
            fixture.observed.snapshot = undefined;
            return result;
        });
        try {
            await fixture.runtime.admitIncomingMessage(first, { kind: 'rtc-peer', peerId: 'sender' });
            expect(fixture.delivered).toEqual([]);
            clearSnapshotAfterCommit.mockRestore();
            fixture.observed.snapshot = createCurrentSnapshot();
            await fixture.runtime.admitIncomingMessage(second, { kind: 'rtc-peer', peerId: 'sender' });
            expect(fixture.delivered).not.toContain(second.id.msgId);
            await fixture.engine.runOnce();
            await expect.poll(async () => {
                await fixture.engine.runOnce();
                return fixture.delivered;
            }).toEqual([first.id.msgId, second.id.msgId]);
        }
        finally {
            await fixture.runtime.dispose();
        }
    });

    it('preserves the predecessor delivery fence when the runtime restarts before its retry', async () => {
        const initial = createReplayFixture(false);
        const first = createMessage({ seq: 1, versioned: true, acknowledge: false });
        const second = createMessage({ seq: 2, versioned: true, acknowledge: false });
        const commit = initial.stores.admissionStore.commitBundle.bind(initial.stores.admissionStore);
        vi.spyOn(initial.stores.admissionStore, 'commitBundle').mockImplementationOnce(async (bundle) => {
            const result = await commit(bundle);
            initial.observed.snapshot = undefined;
            return result;
        });
        await initial.runtime.admitIncomingMessage(first, { kind: 'rtc-peer', peerId: 'sender' });
        expect(initial.delivered).toEqual([]);
        await initial.runtime.dispose();

        const resumed = createReplayFixture(false, initial.stores);
        try {
            await resumed.runtime.admitIncomingMessage(second, { kind: 'rtc-peer', peerId: 'sender' });
            await expect.poll(async () => {
                await resumed.engine.runOnce();
                return resumed.delivered;
            }).toEqual([first.id.msgId, second.id.msgId]);
        }
        finally {
            await resumed.runtime.dispose();
        }
    });

    it('acknowledges a released buffered message to its admitted upstream relay, not its origin', async () => {
        const fixture = createReplayFixture(false);
        const second = createMessage({ seq: 2, versioned: true, acknowledge: true });
        const first = createMessage({ seq: 1, versioned: true, acknowledge: true });
        try {
            await fixture.runtime.admitIncomingMessage(second, { kind: 'rtc-peer', peerId: 'upstream-relay' });
            await fixture.runtime.admitIncomingMessage(first, { kind: 'rtc-peer', peerId: 'upstream-relay' });
            await expect.poll(async () => {
                await fixture.engine.runOnce();
                return fixture.controls.map(parseALControlMessage).filter((control) =>
                    control?.type === 'ack' && control.payload.ackedMsgId === second.id.msgId && control.payload.status === 'delivered'
                );
            }).toEqual([
                { type: 'ack', payload: expect.objectContaining({ toPeerId: 'upstream-relay' }) }
            ]);
        }
        finally {
            await fixture.runtime.dispose();
        }
    });

    it('does not start delivery or schedule a retry when disposed during an admission commit', async () => {
        const fixture = createReplayFixture(false);
        const committed = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        let disposing: Promise<void> | undefined;
        let disposed = false;
        const commit = fixture.stores.admissionStore.commitBundle.bind(fixture.stores.admissionStore);
        vi.spyOn(fixture.stores.admissionStore, 'commitBundle').mockImplementationOnce(async (bundle) => {
            const result = await commit(bundle);
            fixture.observed.snapshot = undefined;
            disposing = fixture.runtime.dispose().then(() => {
                disposed = true;
            });
            committed.resolve();
            await release.promise;
            return result;
        });
        const admission = fixture.runtime.admitIncomingMessage(
            createMessage({ seq: 1, versioned: true, acknowledge: false }),
            { kind: 'rtc-peer', peerId: 'sender' }
        );
        onTestFinished(async () => {
            release.resolve();
            await Promise.all([admission, disposing, fixture.runtime.dispose()]);
        });
        try {
            await committed.promise;
            await Promise.resolve();
            expect(disposed, 'shutdown joins the accepted commit result').toBe(false);
            release.resolve();
            await admission;
            await disposing;
            expect(disposed).toBe(true);
            expect(vi.getTimerCount()).toBe(0);
            fixture.observed.snapshot = createCurrentSnapshot();
            await fixture.engine.runOnce();
            expect(fixture.delivered).toEqual([]);
        }
        finally {
            release.resolve();
            await Promise.all([admission, disposing, fixture.runtime.dispose()]);
        }
    });

    // A session no longer answers resync-required for a sequence its position passed (#1195 slice 2). The predecessor has
    // no lifetime of its own; its delivery work and slot ended with the page's retention, undelivered, so the page held
    // it and lost it: it is told lost in its place, and its successor follows.
    it('tells a predecessor whose delivery work the page no longer holds as lost, in its place, then delivers its successor', async () => {
        const fixture = createReplayFixture(
            false,
            createDefaultInMemoryALInboundRuntimeStores({
                retention: { durableEffectTtlMs: 500, bufferedMessageTtlMs: 5_000 }
            })
        );
        const first = createMessage({ seq: 1, versioned: true, acknowledge: false });
        const second = createMessage({ seq: 2, versioned: true, acknowledge: false });
        const commit = fixture.stores.admissionStore.commitBundle.bind(fixture.stores.admissionStore);
        vi.spyOn(fixture.stores.admissionStore, 'commitBundle').mockImplementationOnce(async (bundle) => {
            const result = await commit(bundle);
            fixture.observed.snapshot = undefined;
            return result;
        });
        try {
            await fixture.runtime.admitIncomingMessage(first, { kind: 'rtc-peer', peerId: 'sender' });
            vi.setSystemTime(Date.now() + 1_000);
            fixture.observed.snapshot = createCurrentSnapshot();

            await fixture.runtime.admitIncomingMessage(second, { kind: 'rtc-peer', peerId: 'sender' });

            expect(fixture.delivered).toEqual([]);
            await expect.poll(async () => {
                await fixture.engine.runOnce();
                return fixture.heard;
            }).toEqual(['told held-message-lost 1-1', `delivered ${second.id.msgId}`]);
            const controls = fixture.controls.map(parseALControlMessage);
            expect(controls).toContainEqual({
                type: 'ack',
                payload: expect.objectContaining({ ackedMsgId: second.id.msgId, status: 'delivered' })
            });
            expect(controls.filter((control) => control?.type === 'nack')).toEqual([]);
        }
        finally {
            await fixture.runtime.dispose();
        }
    });

    it.each([false, true])('keeps live predecessor work ordered when buffer retention is shorter (queued=%s)', async (persist) => {
        const fixture = createReplayFixture(
            false,
            createDefaultInMemoryALInboundRuntimeStores({
                retention: { durableEffectTtlMs: 500, bufferedMessageTtlMs: 50 }
            })
        );
        const first = createMessage({ seq: 1, versioned: true, acknowledge: false, persist });
        const second = createMessage({ seq: 2, versioned: false, acknowledge: false, persist });
        const commit = fixture.stores.admissionStore.commitBundle.bind(fixture.stores.admissionStore);
        vi.spyOn(fixture.stores.admissionStore, 'commitBundle').mockImplementationOnce(async (bundle) => {
            const result = await commit(bundle);
            fixture.observed.snapshot = undefined;
            return result;
        });
        try {
            await fixture.runtime.admitIncomingMessage(first, { kind: 'rtc-peer', peerId: 'sender' });
            vi.setSystemTime(Date.now() + 100);
            fixture.observed.snapshot = { ...createCurrentSnapshot(), group: { ...createCurrentSnapshot().group, snapshotVersion: 4 } };
            await fixture.runtime.admitIncomingMessage(second, { kind: 'rtc-peer', peerId: 'sender' });
            expect(fixture.delivered).toEqual([]);
            fixture.observed.snapshot = createCurrentSnapshot();
            await expect.poll(async () => {
                await fixture.engine.runOnce();
                return fixture.delivered;
            }).toEqual([first.id.msgId, second.id.msgId]);
        }
        finally {
            await fixture.runtime.dispose();
        }
    });

    it('leaves claimed work unconsumed and completes disposal when cancellation starts inside its storage read', async () => {
        const fixture = createReplayFixture(false);
        const reserve = fixture.stores.workQueue.reserveEntries.bind(fixture.stores.workQueue);
        const entered = Promise.withResolvers<void>();
        let disposing: Promise<void> | undefined;
        let readCompleted = false;
        vi.spyOn(fixture.stores.workQueue, 'reserveEntries').mockImplementation(async (request) => {
            const reserved = await reserve(request);
            if (reserved.size > 0) {
                disposing = fixture.runtime.dispose();
                entered.resolve();
                readCompleted = true;
            }
            return reserved;
        });
        try {
            await fixture.runtime.admitIncomingMessage(createMessage({ seq: 1, versioned: true, acknowledge: false }), { kind: 'rtc-peer', peerId: 'sender' });
            await entered.promise;
            await disposing;
            expect(readCompleted, 'The owned storage read must return before its disposal can join the same batch').toBe(true);
        }
        finally {
            await Promise.all([disposing, fixture.runtime.dispose(), fixture.engine.stop()]);
        }
        expect(readCompleted).toBe(true);
        expect(fixture.delivered).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
    });
});

function createReplayFixture(relay: boolean, stores = createDefaultInMemoryALInboundRuntimeStores()): ReplayFixture {
    const observed: ReplayObservedState = { snapshot: createCurrentSnapshot(), overloaded: false };
    const delivered: string[] = [];
    const heard: string[] = [];
    const forwarded: string[] = [];
    const controls: ALMessage[] = [];
    const planner = createReplayPlanner(observed, relay);
    const engine = new InboxOutboxEngine();
    const runtime = new ALInboundMessageRuntime({
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'receiver',
            stores,
            queueEngine: engine,
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'inbox', Temporal.Now.instant())
        }),
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver: 'addressed',
        carrier: 'rtc',
        planIncomingMessage: planner,
        dispatchInboxEntry: async (entry) => {
            const msgId = decodePersistedALMessage(entry.resource).id.msgId;
            delivered.push(msgId);
            heard.push(`delivered ${msgId}`);
        },
        onOrderingSkip: (skip) => {
            heard.push(`told ${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
        },
        forwardMessage: async ({ msg }) => {
            forwarded.push(msg.id.msgId);
        },
        sendControlMessages: async (messages) => {
            controls.push(...messages);
        },
        diagnostics: undefined
    });
    return { runtime, stores, engine, observed, planner, delivered, heard, forwarded, controls };
}

function createReplayPlanner(observed: ReplayObservedState, relay: boolean): ALInboundPlanner {
    return (message, source, observations) => {
        const fromPeerId = source.kind === 'trusted-server' ? undefined : source.peerId;
        const plan = planALMessageHandling(message, {
            selfPeerId: 'receiver',
            fromPeerId,
            ...observations,
            overloaded: observed.overloaded,
            connectedPeerIds: relay ? ['sender', 'downstream'] : ['sender'],
            groupMemberPeerIds: ['sender', 'receiver', 'downstream'],
            overlayNeighborPeerIds: relay ? ['sender', 'downstream'] : ['sender']
        });
        const admission = computeRtcRoomSnapshotAdmission({
            message,
            snapshot: observed.snapshot,
            fromPeerId,
            selfPeerId: 'receiver',
            recipientPeerId: undefined,
            ingressHopVerdict: 'judged',
            layoutChanges: { transitions: [], replacedLayoutOverlapMs: 15_000, planned: null },
            overlay: {
                overlayId: 'room',
                groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
                provenance: 'server',
                state: 'active',
                topology: 'tree',
                name: 'Room',
                sourceGroupStateCausalRevision: { groupRevision: 1, presenceRevision: 1 },
                nextHopSessionIds: ['sender', 'upstream-relay', 'downstream'],
                nextHopsBySessionId: undefined,
                degreeLimit: 3,
                overlayVersion: 1,
                createdByClientId: 'sender',
                createdAtEpochMs: 1,
                updatedAtEpochMs: 1
            },
            nowMs: observations.nowMs
        });
        return toRtcRoomSnapshotHandlingPlan(plan, admission, fromPeerId);
    };
}

/** Every RTC copy of a room multicast carries the audience its origin froze. */
function createMessage(input: ReplayMessageInput): ALMessage {
    return toALFrozenMulticastMessage(createUnfrozenMessage(input), {
        recipientPeerIds: ['receiver', 'upstream-relay', 'downstream'],
        snapshotVersion: 5
    });
}

function createUnfrozenMessage(input: ReplayMessageInput): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: `message-${input.seq}`, contextId: 'room' },
            groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
            typeId: 'chat.message.v1',
            resource: { text: `message ${input.seq}` },
            options: {
                seq: input.seq,
                minSnapshotVersion: input.versioned ? 5 : undefined,
                ack: input.acknowledge ? 'receiver' : 'none',
                reliability: 'at-least-once',
                qos: {
                    ack: { algo: 'hop' },
                    durability: { algo: input.persist ? 'local-inbox' : 'volatile' },
                    congestion: { algo: 'reject' }
                }
            }
        }
    );
}

function acknowledgedIds(controls: readonly ALMessage[]): string[] {
    return controls.flatMap((message) => {
        const control = parseALControlMessage(message);
        return control?.type === 'ack' ? [control.payload.ackedMsgId] : [];
    });
}

function createCurrentSnapshot(): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({
        applicationId: 'app',
        workspaceId: 'workspace',
        groupId: 'room',
        sessionIds: ['sender', 'receiver', 'upstream-relay', 'downstream']
    });
    return {
        ...snapshot,
        group: { ...snapshot.group, snapshotVersion: 5 },
        activeSessions: snapshot.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: Date.now() + 60_000 }))
    };
}
