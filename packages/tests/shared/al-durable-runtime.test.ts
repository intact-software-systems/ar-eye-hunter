import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionMemoryState
} from '@shared/alm/al-admission-backend.ts';
import { ALInboundMessageRuntime, type ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import type { ALOutboundDispatchPlan, ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { createDefaultALOutboundRuntimeResources } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    ALOutboundMessageRuntime,
    createALInboundAdmissionStore,
    createALOutboundAdmissionStore,
    newALMulticastMessage,
    newALNackControlMessage,
    newALUnicastMessage,
    normalizeALRuntimeStoreRetention,
    planALMessageHandling,
    QueueBoxUtilities,
    type ALMessage,
    type ResourceEntry
} from '@shared/mod.ts';

import {
    createOutboundRuntimeWithWorkTask,
    enqueueOutboundOrThrow
} from './alm/outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from './alm/outbound-test-payload.ts';
import { waitForALInboundWorkDueNowSettled, waitForSettledALInboundWork } from './wait-for-al-inbound-work.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { toTestALNackPayload } from '../al-control-test-payloads.ts';
import { createOutboundTestDequeueDependencies } from './alm/create-outbound-test-dequeue-dependencies.ts';

interface RetainedAdmissionState {
    readonly admissionState: ALAdmissionMemoryState;
}

interface RetainedRuntimeStoreSet<TStores> extends RetainedAdmissionState {
    readonly runtimeStores: TStores;
}

describe('AL state retained across runtime recreation', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('keeps inbound dedup decisions across runtime restarts when the storage owner is retained', async () => {
        const stores = createRetainedInboundStoreSet();
        const dispatchedMsgIds: string[] = [];

        const runtime1 = createDefaultInboundRuntime(stores, dispatchedMsgIds);
        const msg = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-1',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'hello'
                },
                options: { ttlMs: 30_000, reliability: 'at-least-once' }
            }
        );

        await runtime1.admitIncomingMessage(msg, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });
        await expect.poll(() => dispatchedMsgIds).toEqual([msg.id.msgId]);

        await runtime1.dispose();
        const restartedStores = createRetainedInboundStoreSet(stores);
        const restartedRuntime = createDefaultInboundRuntime(restartedStores, dispatchedMsgIds);

        await restartedRuntime.admitIncomingMessage(msg, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        // The redelivered duplicate must not dispatch again: settle every retained row before reading.
        await waitForSettledALInboundWork(restartedStores.runtimeStores.workQueue);
        expect(dispatchedMsgIds).toEqual([msg.id.msgId]);
    });

    it('releases buffered ordered messages after restart when the missing sequence arrives', async () => {
        const stores = createRetainedInboundStoreSet();
        const dispatchedMsgIds: string[] = [];
        const controlMessages: ALMessage[] = [];

        const runtime1 = createDefaultInboundRuntime(stores, dispatchedMsgIds, controlMessages);
        const seq2 = createBufferedOrderedMessage(2, 'two');
        const seq1 = createBufferedOrderedMessage(1, 'one');

        await runtime1.admitIncomingMessage(seq2, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        // A gap retains no work due now, only its renewal's timer due later, so the queue is read once nothing is due.
        await waitForALInboundWorkDueNowSettled(stores.runtimeStores.workQueue);
        await expect.poll(() =>
            stores.runtimeStores.admissionStore.readBufferedRelease({
                trackKey: toALOrderingTrackKey(seq2)!,
                seq: 2,
                nowMs: Date.now()
            })
        ).toBeDefined();
        expect(dispatchedMsgIds).toEqual([]);

        await runtime1.dispose();
        const runtime2 = createDefaultInboundRuntime(
            createRetainedInboundStoreSet(stores),
            dispatchedMsgIds,
            controlMessages
        );

        await runtime2.admitIncomingMessage(seq1, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        await expect.poll(() => dispatchedMsgIds).toEqual([seq1.id.msgId, seq2.id.msgId]);
        expect(controlMessages.map((msg) => msg.payload.typeId)).toContain(
            'al.control.nack.v5'
        );
    });

    it('retains immutable message payloads and latest supersedence across outbound restarts', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const sent: OutboundTestPayload[] = [];
        const stores = createRetainedOutboundStoreSet();
        const runtime = createDefaultOutboundRuntime(stores, sent);
        const firstPresence = createPresenceMessage('presence-1', true);
        const [firstEntry] = await enqueueOutboundOrThrow(runtime, firstPresence);
        await runtime.dispose();

        const restartedStores = createRetainedOutboundStoreSet(stores);
        const restarted = createDefaultOutboundRuntime(restartedStores, sent);
        vi.setSystemTime(Date.now() + 1);
        const secondPresence = createPresenceMessage('presence-2', false);
        const [secondEntry] = await enqueueOutboundOrThrow(restarted, secondPresence);

        expect(secondEntry.key).not.toEqual(firstEntry.key);
        const admission = restartedStores.runtimeStores.admissionStore;
        expect(await admission.readMessageSupersedence([firstPresence, secondPresence])).toEqual([
            { status: 'fulfilled', value: true },
            { status: 'fulfilled', value: false }
        ]);
        expect((await admission.readSentMessage(firstPresence.id.msgId))?.msg.payload).toEqual(firstPresence.payload);
        expect((await admission.readSentMessage(secondPresence.id.msgId))?.msg.payload).toEqual(secondPresence.payload);
    });

    it('retransmits cached ordered messages after an outbound restart', async () => {
        const sent: OutboundTestPayload[] = [];
        const stores = createRetainedOutboundStoreSet();
        const runtime = createDefaultOutboundRuntime(stores, sent);
        const seq1 = {
            ...createOutboundMessage('msg-seq-1'),
            ordering: {
                orderingKey: 'conversation-1',
                epoch: 0,
                seq: 1
            }
        };
        const seq2 = {
            ...createOutboundMessage('msg-seq-2'),
            ordering: {
                orderingKey: 'conversation-1',
                epoch: 0,
                seq: 2
            }
        };

        await enqueueOutboundOrThrow(runtime, seq1);
        await enqueueOutboundOrThrow(runtime, seq2);

        await runtime.dispose();
        const restartedForRepair = createDefaultOutboundRuntime(
            createRetainedOutboundStoreSet(stores),
            sent
        );

        await restartedForRepair.acceptControlMessage(
            newALNackControlMessage(
                { v: 4, msgId: 'control-gap', ts: 1, senderId: 'peer-1', traceId: 'trace-al-durable-runtime' },
                toTestALNackPayload({
                    msgId: seq2.id.msgId,
                    fromPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-1',
                    toPeerId: 'self',
                    reason: 'gap',
                    observedAtEpochMs: 1,
                    orderingKey: toALOrderingTrackKey(seq1),
                    expectedSeq: 1,
                    missingRanges: [{ from: 1, to: 1 }]
                })
            ),
            'peer'
        );

        expect(sent).toContainEqual({ kind: 'send', msgId: seq1.id.msgId, phase: 'immediate' });
        await expect.poll(() => sent.filter((entry) => entry.msgId === seq1.id.msgId && entry.kind === 'repair' && entry.trigger === 'nack')).toHaveLength(1);
    });

    it('continues pending outbound acknowledgement timers after restart', async () => {
        vi.useFakeTimers();

        const sent: Array<OutboundTestPayload> = [];
        const stores = createRetainedOutboundStoreSet();
        const runtime1 = createDefaultOutboundRuntime(stores, sent);
        const msg = createOutboundMessage('msg-timeout');

        await enqueueOutboundOrThrow(runtime1, msg);
        await runtime1.dispose();

        const runtime2 = createDefaultOutboundRuntime(
            createRetainedOutboundStoreSet(stores),
            sent
        );
        await runtime2.ready();

        await vi.advanceTimersByTimeAsync(120);

        expect(sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' },
            { kind: 'repair', msgId: msg.id.msgId, trigger: 'ack-timeout', phase: 'immediate' }
        ]);
    });

    it('claims a shared pending outbound acknowledgement timeout from only one runtime', async () => {
        vi.useFakeTimers();

        const sent: Array<OutboundTestPayload> = [];
        const stores = createRetainedOutboundStoreSet();
        const runtime1 = createDefaultOutboundRuntime(stores, sent);
        const msg = createOutboundMessage('msg-shared-timeout');

        await enqueueOutboundOrThrow(runtime1, msg);

        const runtime2 = createDefaultOutboundRuntime(
            createRetainedOutboundStoreSet(stores),
            sent
        );
        await runtime2.ready();

        await vi.advanceTimersByTimeAsync(120);

        expect(sent.filter((entry) => entry.kind === 'send')).toHaveLength(1);
        expect(sent.filter((entry) => entry.kind === 'repair')).toHaveLength(1);

        await Promise.all([runtime1.dispose(), runtime2.dispose()]);
    });
});

function createRetainedInboundStoreSet(
    existing?: RetainedAdmissionState
): RetainedRuntimeStoreSet<ALInboundRuntimeStores> {
    const admissionState = existing?.admissionState ??
        createInMemoryALAdmissionState();

    const backend = new InMemoryAdmissionBackend(admissionState, Date.now);
    return {
        admissionState,
        runtimeStores: {
            workQueue: backend.workQueue,
            admissionStore: createALInboundAdmissionStore({
                nowMs: Date.now,
                namespace: 'durable-test:inbound:admission',
                backend,
                orderingTrackTtlMs: 5 * 60_000,
                supersedenceTrackTtlMs: 5 * 60_000,
                retention: normalizeALRuntimeStoreRetention(),
                maxOrderingTracks: undefined,
                maxDeliveredMarkers: undefined
            })
        }
    };
}

function createDefaultInboundRuntime(
    stores: RetainedRuntimeStoreSet<ALInboundRuntimeStores>,
    dispatchedMsgIds: string[],
    controlMessages: ALMessage[] = []
): ALInboundMessageRuntime {
    const runtime = new ALInboundMessageRuntime({
        onOrderingSkip: () => {},
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'self',
            stores: stores.runtimeStores,
            toInboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'inbox', Temporal.Now.instant())
        }),
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver: 'addressed',
        carrier: 'ws',
        planIncomingMessage: (msg, source, observations) =>
            planALMessageHandling(msg, {
                selfPeerId: 'self',
                fromPeerId: source.kind === 'trusted-server' ? undefined : source.peerId,
                connectedPeerIds: ['peer-1', 'peer-2'],
                groupMemberPeerIds: ['self', 'peer-1', 'peer-2'],
                overlayNeighborPeerIds: ['peer-2'],
                ...observations
            }),
        dispatchInboxEntry: async (entry: ResourceEntry) => {
            const msg = decodePersistedALMessage(entry.resource);
            dispatchedMsgIds.push(msg.id.msgId);
        },
        sendControlMessages: async (messages) => {
            controlMessages.push(...messages);
        },
        diagnostics: undefined
    });
    onTestFinished(() => runtime.dispose());
    return runtime;
}

function createRetainedOutboundStoreSet(
    existing?: RetainedAdmissionState
): RetainedRuntimeStoreSet<ALOutboundRuntimeStores<OutboundTestPayload>> {
    const admissionState = existing?.admissionState ??
        createInMemoryALAdmissionState();
    const outboundBackend = new InMemoryAdmissionBackend(admissionState, Date.now);

    return {
        admissionState,
        runtimeStores: {
            admissionStore: createALOutboundAdmissionStore({
                decodePrepared: decodeOutboundTestPayload,
                nowMs: Date.now,
                namespace: 'durable-test:outbound:admission',
                canonicalScope: 'durable-test:outbound:admission',
                backend: outboundBackend,
                supersedenceTrackTtlMs: 5 * 60_000,
                retention: normalizeALRuntimeStoreRetention()
            }),
            workQueue: outboundBackend.workQueue
        }
    };
}

function createDefaultOutboundRuntime(
    stores: RetainedRuntimeStoreSet<ALOutboundRuntimeStores<OutboundTestPayload>>,
    sent: OutboundTestPayload[]
): ALOutboundMessageRuntime<OutboundTestPayload> {
    const runtime = createOutboundRuntimeWithWorkTask(() =>
        new ALOutboundMessageRuntime<OutboundTestPayload>({
            ...createDefaultALOutboundRuntimeResources({
                decodePrepared: decodeOutboundTestPayload,
                stores: stores.runtimeStores
            }),
            ...createOutboundTestDequeueDependencies(planOutboundTestMessage),
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' },
            toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
            decodePreparedMessage: decodeOutboundTestPayload,
            readMessageFromEntry: (entry) => decodePersistedALMessage(entry.resource),
            planOutgoingMessage: planOutboundTestMessage,
            planRepairMessage: async (msg, request) => ({
                msg: msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [
                    {
                        kind: 'repair',
                        msgId: msg.id.msgId,
                        trigger: request.trigger
                    }
                ]
            }),
            sendPreparedMessage: async (prepared, phase) => {
                sent.push({ ...prepared, phase });

                return { status: 'sent' as const, submissionAttempted: true };
            }
        })
    );
    onTestFinished(() => runtime.dispose());
    return runtime;
}

function planOutboundTestMessage(msg: ALMessage): ALOutboundDispatchPlan<OutboundTestPayload> {
    if (msg.payload.typeId === 'presence.state.v1') {
        return {
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [],
            supersedenceTracking: { enabled: true, algo: 'latest-wins', key: `presence:${msg.route.contextId}` }
        };
    }
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'volatile',
        preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
        ackTracking: { enabled: true, timeoutMs: 100, maxAttempts: 1, expectedPeerIds: ['peer-1'], nextHopPeerIds: ['peer-1'], mode: 'hop' },
        repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 1 }
    };
}

function createPresenceMessage(resourceId: string, online: boolean): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'presence', resourceId, contextId: 'room-1' },
            toPeerId: 'peer-1',
            typeId: 'presence.state.v1',
            resource: { online },
            options: { ttlMs: 30_000 }
        }
    );
}

function createBufferedOrderedMessage(seq: number, text: string): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route: {
                topicId: 'chat',
                resourceId: `msg-${seq}`,
                contextId: 'group-1'
            },
            groupRef: groupRef('group-1'),
            typeId: 'chat.message.v1',
            resource: {
                text
            },
            options: {
                ttlMs: 30_000,
                seq,
                reliability: 'at-least-once',
                ack: 'none',
                qos: {
                    durability: {
                        algo: 'volatile'
                    }
                }
            }
        }
    );
}

function createOutboundMessage(resourceId: string): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: {
                topicId: 'chat',
                resourceId,
                contextId: 'conversation-1'
            },
            toPeerId: 'peer-1',
            typeId: 'chat.private-text.v1',
            resource: {
                text: resourceId
            },
            options: { ttlMs: 30_000 }
        }
    );
}

function groupRef(groupId: string): GroupRef {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId
    };
}
