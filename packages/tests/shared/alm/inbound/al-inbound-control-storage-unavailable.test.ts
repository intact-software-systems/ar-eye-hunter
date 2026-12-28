import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, type ALPendingAckSnapshot } from '@shared/al-contracts/al-control.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { createDefaultInMemoryALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { ALInboundMessageRuntime, type ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';

const SCOPE = { applicationId: 'app-1', workspaceId: 'workspace-1' };

const SOURCE: ALInboundMessageRuntime.Source = { kind: 'ws-client', peerId: 'peer-2', authenticatedScope: SCOPE };

const UNPERSISTED = {
    kind: 'storage-unavailable',
    cause: 'quota',
    detail: 'QuotaExceededError: The quota has been exceeded.'
} as const;

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('inbound control whose outbound store cannot persist it', () => {
    // The first attempt already committed the inbound admission, so the retry is refused there; the outbound owner still
    // needs the control, which settles its own copy.
    it('retries the admit-control replay claim and hands the control over again until its outbound owner has it', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        await seedPendingAcknowledgement(stores);
        const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
        vi.spyOn(stores.admissionStore, 'commitBundle')
            .mockResolvedValueOnce('conflict')
            .mockImplementation(commitBundle);
        const handedOver: string[] = [];
        const { runtime } = createRuntime(stores, async (msg) => {
            handedOver.push(msg.id.msgId);
            return handedOver.length === 1 ? UNPERSISTED : undefined;
        });

        const pending = await runtime.admitIncomingMessage(createAcknowledgement(), SOURCE);

        expect(pending.right).toEqual({ kind: 'pending-admission' });
        await expect.poll(() => readAdmitControlStatuses(stores)).toEqual(['RETRY']);
        expect(handedOver).toEqual(['control-ack']);
        vi.setSystemTime(Date.now() + 60_000);
        await expect.poll(() => readAdmitControlStatuses(stores)).toEqual(['COMPLETED']);
        expect(handedOver).toEqual(['control-ack', 'control-ack']);
    });

    it('leaves the hand-over of a replay that its runtime closed on to the next runtime of the store', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        await seedPendingAcknowledgement(stores);
        const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
        const handedOver: string[] = [];
        const recordHandOver = async (msg: ALMessage) => {
            handedOver.push(msg.id.msgId);
        };
        const { runtime } = createRuntime(stores, recordHandOver);
        vi.spyOn(stores.admissionStore, 'commitBundle')
            .mockResolvedValueOnce('conflict')
            .mockImplementationOnce(async (bundle) => {
                const committed = await commitBundle(bundle);
                void runtime.dispose();
                return committed;
            })
            .mockImplementation(commitBundle);

        await runtime.admitIncomingMessage(createAcknowledgement(), SOURCE);
        await expect.poll(() => readAdmitControlStatuses(stores)).toEqual(['RETRY']);
        expect(handedOver).toEqual([]);
        vi.setSystemTime(Date.now() + 60_000);
        await createRuntime(stores, recordHandOver).runtime.ready();

        await expect.poll(() => readAdmitControlStatuses(stores)).toEqual(['COMPLETED']);
        expect(handedOver).toEqual(['control-ack']);
    });

    // An outbound owner that closed with the page answers nothing for a control it never took.
    it('hands a control over again when its runtime closed during the hand-over', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        await seedPendingAcknowledgement(stores);
        vi.spyOn(stores.admissionStore, 'commitBundle').mockResolvedValueOnce('conflict');
        const offered = Promise.withResolvers<void>();
        const closed = Promise.withResolvers<void>();
        const { runtime } = createRuntime(stores, async () => {
            offered.resolve();
            await closed.promise;
        });

        await runtime.admitIncomingMessage(createAcknowledgement(), SOURCE);
        await offered.promise;
        void runtime.dispose();
        closed.resolve();
        await expect.poll(() => readAdmitControlStatuses(stores)).toEqual(['RETRY']);
        vi.setSystemTime(Date.now() + 60_000);
        const handedOver: string[] = [];
        const next = createRuntime(stores, async (msg) => {
            handedOver.push(msg.id.msgId);
        });
        await next.runtime.ready();

        await expect.poll(() => readAdmitControlStatuses(stores)).toEqual(['COMPLETED']);
        expect(handedOver).toEqual(['control-ack']);
    });

    it('hands a parked control over when the relay row it answers is gone by its replay', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        await seedPendingAcknowledgement(stores);
        const readSurface = vi.spyOn(stores.admissionStore, 'readControlDecisionSurface');
        vi.spyOn(stores.admissionStore, 'commitBundle').mockImplementationOnce(async () => {
            readSurface.mockResolvedValue(undefined);
            return 'conflict';
        });
        const handedOver: string[] = [];
        const { runtime } = createRuntime(stores, async (msg) => {
            handedOver.push(msg.id.msgId);
        });

        const pending = await runtime.admitIncomingMessage(createAcknowledgement(), SOURCE);

        expect(pending.right).toEqual({ kind: 'pending-admission' });
        await expect.poll(() => readAdmitControlStatuses(stores)).toEqual(['COMPLETED']);
        expect(handedOver).toEqual(['control-ack']);
    });

    // The carrier still reads an unhandled control; the diagnostic says it was storage, not a foreign control.
    it('answers an inline control not handled and names the storage failure in its admission outcome', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        await seedPendingAcknowledgement(stores);
        const { runtime, diagnostics } = createRuntime(stores, async () => UNPERSISTED);

        const admitted = await runtime.admitIncomingMessage(createAcknowledgement(), SOURCE);

        expect(admitted.right).toEqual({ kind: 'control', handled: false });
        expect(diagnostics.filter((event) => event.kind === 'admission-outcome')).toMatchObject([{
            outcome: 'not-handled',
            reason: 'storage-unavailable: quota'
        }]);
    });

    // A control the inbound store itself cannot read is answered the same way, and named the same way.
    it('names an inline control its inbound store cannot read as a storage failure', async () => {
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        vi.spyOn(stores.admissionStore, 'readControlDecisionSurface').mockRejectedValue(
            new DOMException('The quota has been exceeded.', 'QuotaExceededError')
        );
        const { runtime, diagnostics } = createRuntime(stores, async () => undefined);

        const admitted = await runtime.admitIncomingMessage(createAcknowledgement(), SOURCE);

        expect(admitted.right).toEqual({ kind: 'control', handled: false });
        expect(diagnostics.filter((event) => event.kind === 'admission-outcome')).toMatchObject([{
            outcome: 'not-handled',
            reason: 'storage-unavailable: quota'
        }]);
    });
});

describe('a retained control\'s replay', () => {
    it('states the verdict its replay reached after the pending its ingress stated', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        await seedPendingAcknowledgement(stores);
        const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
        vi.spyOn(stores.admissionStore, 'commitBundle')
            .mockResolvedValueOnce('conflict')
            .mockImplementation(commitBundle);
        const { runtime, diagnostics } = createRuntime(stores, async () => undefined);

        await runtime.admitIncomingMessage(createAcknowledgement(), SOURCE);

        await expect.poll(() => readAdmitControlStatuses(stores)).toEqual(['COMPLETED']);
        expect(toAdmissionOutcomes(diagnostics)).toEqual([
            { outcome: 'pending', reason: 'pending-admission', fromPeerId: 'peer-2' },
            { outcome: 'committed', reason: 'control', fromPeerId: null }
        ]);
    });

    it('states the storage failure of a replay whose hand-over could not persist it', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        await seedPendingAcknowledgement(stores);
        const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
        vi.spyOn(stores.admissionStore, 'commitBundle')
            .mockResolvedValueOnce('conflict')
            .mockImplementation(commitBundle);
        const { runtime, diagnostics } = createRuntime(stores, async () => UNPERSISTED);

        await runtime.admitIncomingMessage(createAcknowledgement(), SOURCE);

        await expect.poll(() => readAdmitControlStatuses(stores)).toEqual(['RETRY']);
        expect(toAdmissionOutcomes(diagnostics)).toEqual([
            { outcome: 'pending', reason: 'pending-admission', fromPeerId: 'peer-2' },
            { outcome: 'not-handled', reason: 'storage-unavailable: quota', fromPeerId: null }
        ]);
    });

    it('states a replay that finds the control past its deadline rejected, expired', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        await seedPendingAcknowledgement(stores);
        let runtimeClockAheadMs = 0;
        const commitBundle = stores.admissionStore.commitBundle.bind(stores.admissionStore);
        // The runtime's clock passes the control's deadline once its ingress commit lost, before the replay reads it.
        vi.spyOn(stores.admissionStore, 'commitBundle')
            .mockImplementationOnce(async () => {
                runtimeClockAheadMs = 3_600_000;
                return 'conflict';
            })
            .mockImplementation(commitBundle);
        const { runtime, diagnostics } = createRuntime(stores, async () => undefined, () => Date.now() + runtimeClockAheadMs);

        await runtime.admitIncomingMessage(createAcknowledgement(), SOURCE);

        await expect.poll(() => readAdmitControlStatuses(stores)).toEqual(['COMPLETED']);
        expect(toAdmissionOutcomes(diagnostics)).toEqual([
            { outcome: 'pending', reason: 'pending-admission', fromPeerId: 'peer-2' },
            { outcome: 'rejected', reason: 'expired', fromPeerId: null }
        ]);
    });
});

function toAdmissionOutcomes(
    diagnostics: readonly ALInboundRuntimeDiagnosticsEvent[]
): readonly Readonly<{ outcome: string; reason: string; fromPeerId: string | null; }>[] {
    return diagnostics.flatMap((event) =>
        event.kind === 'admission-outcome'
            ? [{ outcome: event.outcome, reason: event.reason, fromPeerId: event.fromPeerId }]
            : []
    );
}

interface InboundControlRuntime {
    readonly runtime: ALInboundMessageRuntime;
    readonly diagnostics: readonly ALInboundRuntimeDiagnosticsEvent[];
}

/** `nowMs` is the runtime's own clock; the stores and their work queue keep reading `Date.now`. */
function createRuntime(
    stores: ALInboundRuntimeStores,
    onControlMessage: ALInboundMessageRuntime.Dependencies['onControlMessage'],
    nowMs: () => number = Date.now
): InboundControlRuntime {
    const diagnostics: ALInboundRuntimeDiagnosticsEvent[] = [];
    const runtime = new ALInboundMessageRuntime({
        onOrderingSkip: () => {},
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'self',
            nowMs,
            workNowMs: Date.now,
            stores,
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
        dispatchInboxEntry: async () => {},
        sendControlMessages: async () => {},
        onControlMessage,
        diagnostics: (event) => diagnostics.push(event)
    });
    onTestFinished(() => runtime.dispose());
    return { runtime, diagnostics };
}

function createAcknowledgement(): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: 'control-ack', ts: 1, senderId: 'peer-2', traceId: 'trace-al-inbound-control-storage-unavailable' },
        toTestALAckPayload({
            ackedMsgId: 'acked-msg',
            originPeerId: 'peer-1',
            logicalRecipientPeerId: 'peer-2',
            fromPeerId: 'peer-2',
            toPeerId: 'self',
            status: 'delivered',
            observedAtEpochMs: 1,
            carrier: 'ws'
        })
    );
}

/** The relayed message this receiver still waits on an acknowledgement for, from `peer-2`. */
async function seedPendingAcknowledgement(stores: ALInboundRuntimeStores): Promise<void> {
    const expireAtTimestamp = Date.now() + 300_000;
    const message = createRelayedMessage();
    const source = { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: SCOPE } as const;
    const read = await stores.admissionStore.readIncomingMessage({
        selfPeerId: 'self',
        orderingObserver: 'addressed',
        msg: message,
        source,
        nowMs: Date.now(),
        prePlan: planALMessageHandling(message, { selfPeerId: 'self', nowMs: Date.now() })
    });
    await stores.admissionStore.commitBundle({
        admissionExpiresAtMs: null,
        senderId: 'peer-1',
        observations: read.observations,
        mutations: [{
            kind: 'set-msg-owner',
            value: { msgId: 'acked-msg', senderId: 'peer-1', source, supersedenceKey: null, deliveredLocally: true },
            expireAtTimestamp
        }, {
            kind: 'set-control-pending',
            msgId: 'acked-msg',
            senderId: 'peer-1',
            expireAtTimestamp,
            value: { kind: 'pending', value: createAwaitedAcknowledgement() }
        }, {
            kind: 'set-control-owners',
            msgId: 'acked-msg',
            value: { ambiguous: false, values: [{ peerId: 'peer-2', senderId: 'peer-1' }] },
            expireAtTimestamp
        }],
        durableEffects: []
    });
}

/** The receiver's row toward `peer-1`, still waiting on `peer-2`'s acknowledgement. */
function createAwaitedAcknowledgement(): ALPendingAckSnapshot {
    return {
        toPeerId: 'peer-1',
        status: 'subtree-complete',
        localReady: false,
        expectedFromPeerIds: ['peer-2'],
        ackedFromPeerIds: [],
        outsideAudiencePeerIds: [],
        carrier: 'ws'
    };
}

function createRelayedMessage(): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route: { topicId: 'chat', resourceId: 'acked-msg', contextId: 'group-1' },
            groupRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'group-1' },
            typeId: 'chat.message.v1',
            resource: { text: 'relayed' },
            options: { seq: 1, reliability: 'at-least-once', ack: 'none', qos: { durability: { algo: 'volatile' } } }
        }
    );
    return { ...message, id: { ...message.id, msgId: 'acked-msg' } };
}

async function readAdmitControlStatuses(stores: ALInboundRuntimeStores): Promise<readonly string[]> {
    const rows = await Promise.all(
        (await stores.workQueue.getAllKeys()).map(async (key) => await stores.workQueue.getItem(key))
    );
    return rows
        .filter((row) => row !== undefined)
        .filter((row) => decodeALInboundWorkEntry(row, stores.admissionStore.namespace).payload.kind === 'admit-control')
        .map((row) => row.status);
}
