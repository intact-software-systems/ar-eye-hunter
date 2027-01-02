import { Temporal } from '@js-temporal/polyfill';
import { toPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    createQueueBoxPubSubOutboxPublisher,
    installQueueBoxPubSubBridge,
    type QueueBoxPubSubOutboxPublisher
} from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import {
    computeWsOutboxProvenanceDigest,
    toWsOutboxProvenanceKey,
    WS_OUTBOX_PROVENANCE_NAMESPACE,
    WsOutboxProvenanceReader,
    type WsOutboxProvenance
} from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundPlanningAuthority } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type {
    WsCapturedRecipientEligibilityFilter,
    WsCapturedRecipientEligibilityFilters,
    WsOutboxDeliveryOutcome
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import {
    createDefaultWsQueueBoxServerService,
    type WsQueueBoxServerService
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { decodeSentALMessage } from '../../../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';
import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };
const ACCOUNT = { ...SCOPE, principalId: 'principal' };
const ROOM = { ...SCOPE, groupId: 'room' };
const PASS_THROUGH_FILTERS: Pick<WsCapturedRecipientEligibilityFilters, 'local' | 'socket'> = {
    local: async (input) => input.candidateSessionIds,
    socket: async (input) => input.candidateSessionIds
};

describe('verified direct room row delivery', () => {
    it('keeps direct row exclusions at the cluster socket boundary', async () => {
        const bridge = new RecordingBridge();
        const fixture = await createBridgedRoomFixture(bridge, PASS_THROUGH_FILTERS);
        await fixture.publish(['session', 'late'], 'excluded');
        await fixture.engine.runOnce();
        await expect.poll(() => bridge.published.length).toBe(1);
        expect(fixture.native.get('session')!.sent).toEqual([]);
        expect(fixture.native.get('late')!.sent).toHaveLength(1);
    });
    it('replaces the observed direct key and audience when canonical admission wins', async () => {
        const fixture = new RoomFixture();
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route: { topicId: 'snapshot', resourceId: 'room', contextId: 'event' },
            scope: 'room',
            typeId: 'snapshot.v1',
            resource: {},
            options: {
                ttlMs: 30_000,
                groupRef: ROOM,
                qos: { durability: { algo: 'local-outbox' } }
            }
        });
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        const winner = await fixture.service.enqueueOutboxIfAbsent(message, {
            admittedAudience: ['winner-peer'],
            admittedConnectionGenerationIds: undefined,
            recipientScope: undefined
        });
        expect(winner.verdict.kind).toBe('admitted');
        const authorities: (ALOutboundPlanningAuthority | undefined)[] = [];
        await fixture.stores.admissionStore.readOutgoingMessage({
            msg: message,
            observedCanonicalEntry: entry,
            intent: 'dequeue',
            stampsAppliedSupersedence: false,
            dequeueAuthority: { admittedAudience: ['session'], audienceJudged: true, recipientScope: undefined },
            planner: (msg, authority) => {
                authorities.push(authority);
                return { msg, lane: 'durable', dropReasonCode: undefined, preparedMessages: [] };
            }
        });
        expect(authorities).toEqual([{
            admittedAudience: ['winner-peer'],
            audienceJudged: false,
            recipientScope: undefined,
            referenceKey: winner.entry!.key
        }]);
    });
    it('publishes the winning canonical row when its admission races the verified direct dequeue', async () => {
        const bridge = new RecordingBridge();
        const fixture = await createBridgedRoomFixture(bridge, PASS_THROUGH_FILTERS);
        const winnerEngine = new InboxOutboxEngine();
        const winnerService = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            name: 'server',
            socket: new JsonWebSocketServer(),
            outbox: fixture.stores.workQueue,
            outboundStores: fixture.stores,
            queueEngine: winnerEngine
        });
        onTestFinished(async () => {
            const cleanup = await Promise.allSettled([winnerService.dispose(), winnerEngine.stop()]);
            const failure = cleanup.find((outcome) => outcome.status === 'rejected');
            if (failure?.status === 'rejected') {
                throw failure.reason;
            }
        });
        const readProof = fixture.reader.readProducerProvenance.bind(fixture.reader);
        vi.spyOn(fixture.reader, 'readProducerProvenance').mockImplementationOnce(async (message, entry) => {
            const authority = await readProof(message, entry);
            const winner = await winnerService.enqueueOutboxIfAbsent(message, {
                admittedAudience: ['session'],
                admittedConnectionGenerationIds: undefined,
                recipientScope: undefined
            });
            expect(winner.verdict.kind).toBe('admitted');
            return authority;
        });
        const { message, entry } = await fixture.publish(['late']);
        await fixture.engine.runOnce();
        await expect.poll(() => bridge.published.length).toBeGreaterThan(0);
        const winner = await fixture.stores.admissionStore.readSentMessage(message.id.msgId);
        expect(winner?.outboxKey?.topicId).toBe('AL_OUTBOUND_MESSAGE');
        expect(bridge.published.map((publication) => publication.key)).toEqual([winner!.outboxKey]);
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(entry.key))?.status).toBe(EntityStatus.COMPLETED);
        expect(fixture.native.get('peer-socket')!.sent).toHaveLength(1);
        expect(decodeSentALMessage(fixture.native.get('peer-socket')!.sent[0]!)).toEqual(winner!.msg);
        expect(fixture.native.get('session')!.sent).toEqual([]);
        expect(fixture.native.get('late')!.sent).toEqual([]);
    });
    it('keeps canonical room bridge delivery peer-based with the same captured IDs', async () => {
        const bridge = new RecordingBridge();
        const fixture = await createBridgedRoomFixture(bridge, PASS_THROUGH_FILTERS);
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route: { topicId: 'snapshot', resourceId: 'room', contextId: 'event' },
            scope: 'room',
            typeId: 'snapshot.v1',
            resource: {},
            options: {
                ttlMs: 30_000,
                groupRef: ROOM,
                qos: { durability: { algo: 'local-outbox' } }
            }
        });
        await fixture.service.enqueueOutboxIfAbsent(message, {
            admittedAudience: ['session'],
            admittedConnectionGenerationIds: undefined,
            recipientScope: undefined
        });
        await fixture.engine.runOnce();
        await expect.poll(() => bridge.published.length).toBe(1);
        expect(fixture.native.get('peer-socket')!.sent).toHaveLength(1);
        expect(fixture.native.get('session')!.sent).toEqual([]);
    });
    it('freezes session identity through first dequeue and restarted delivery after proof removal', async () => {
        const fixture = new RoomFixture();
        const { message, entry } = await fixture.publish(['session']);
        await fixture.engine.runOnce();
        await expect.poll(() => fixture.native.get('session')!.sent.length).toBe(1);
        expect(fixture.native.get('peer-socket')!.sent).toEqual([]);
        expect(fixture.native.get('late')!.sent).toEqual([]);
        expect(await fixture.service.readCapturedPolicy(message, entry, undefined)).toEqual(expect.objectContaining({ admittedAudience: ['session'] }));
        expect(await fixture.service.readCapturedPolicy(message, entry, undefined)).not.toHaveProperty('recipientScope');
        await fixture.repository.deleteByKey(WS_OUTBOX_PROVENANCE_NAMESPACE, toWsOutboxProvenanceKey(entry.key));
        fixture.restart();
        await fixture.redeliver(entry);
        expect(await fixture.service.readCapturedPolicy(message, entry, undefined)).toEqual(expect.objectContaining({ admittedAudience: ['session'] }));
        expect(await fixture.service.readCapturedPolicy(message, entry, undefined)).not.toHaveProperty('recipientScope');
        expect(fixture.native.get('peer-socket')!.sent).toEqual([]);
        expect(fixture.native.get('late')!.sent).toEqual([]);
    });

    it('retries a failed native send after restart without its removed producer sidecar', async () => {
        const fixture = new RoomFixture();
        const readProof = fixture.reader.readProducerProvenance.bind(fixture.reader);
        vi.spyOn(fixture.reader, 'readProducerProvenance').mockImplementation(async (message, entry) => {
            const authority = await readProof(message, entry);
            await fixture.repository.deleteByKey(WS_OUTBOX_PROVENANCE_NAMESPACE, toWsOutboxProvenanceKey(entry.key));
            return authority;
        });
        const send = vi.spyOn(fixture.socket, 'sendEncoded').mockImplementation(() => {
            throw new Error('Transport unavailable before restart');
        });
        const { message, entry } = await fixture.publish(['session']);
        await fixture.engine.runOnce();
        await expect.poll(() => fixture.outcomes).toContainEqual({
            status: 'retryable-transport-failure',
            messageId: message.id.msgId,
            reason: 'Transport unavailable before restart'
        });
        fixture.restart();
        send.mockRestore();
        expect(await fixture.repository.findEntry(WS_OUTBOX_PROVENANCE_NAMESPACE, toWsOutboxProvenanceKey(entry.key))).toBeUndefined();
        await expect.poll(async () => {
            fixture.engine.wakeAfterExternalWrite(new Set([EnqueuedType.WS_OUTBOX]));
            await fixture.engine.runOnce();
            return fixture.native.get('session')!.sent.length;
        }).toBe(1);
        expect(fixture.native.get('peer-socket')!.sent).toEqual([]);
        expect(fixture.native.get('late')!.sent).toEqual([]);
    });

    it.each(['wrong-scope', 'replaced-generation', 'expired-auth', 'empty'] as const)('refuses %s recipients', async (kind) => {
        const fixture = new RoomFixture();
        const { entry } = await fixture.publish(kind === 'empty' ? [] : ['session']);
        if (kind === 'wrong-scope') {
            fixture.authentication.scope = { ...SCOPE, workspaceId: 'other' };
        }
        if (kind === 'expired-auth') {
            fixture.authentication.expiresAtEpochMs = 0;
        }
        if (kind === 'replaced-generation') {
            const encode = fixture.socket.encode.bind(fixture.socket);
            vi.spyOn(fixture.socket, 'encode').mockImplementation((message) => {
                fixture.addSocket('session');
                return encode(message);
            });
        }
        await fixture.engine.runOnce();
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(entry.key))?.status).toBe(EntityStatus.COMPLETED);
        expect([...fixture.native.values()].flatMap((native) => native.sent)).toEqual([]);
    });

    it.each(['missing', 'wrong-room', 'broad', 'principal', 'forged-canonical-key'] as const)('refuses %s provenance', async (kind) => {
        const fixture = new RoomFixture();
        const { entry } = await fixture.publish(['session'], kind);
        await fixture.engine.runOnce();
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(entry.key))?.status).toBe(EntityStatus.NON_RETRYABLE);
        expect([...fixture.native.values()].flatMap((native) => native.sent)).toEqual([]);
    });

    it('decodes a dequeued room row once from its claim to its bridge publication and socket send', async () => {
        const bridge = new RecordingBridge();
        const fixture = await createBridgedRoomFixture(bridge, PASS_THROUGH_FILTERS);
        const { message, entry } = await fixture.publish(['session']);
        const decodes = countMessageDecodes(message);

        await fixture.engine.runOnce();
        await expect.poll(() => fixture.native.get('session')!.sent.length).toBe(1);
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(entry.key))?.status).toBe(EntityStatus.COMPLETED);

        // Before step 2g the row was parsed and validated twelve times on this path.
        expect(bridge.published).toHaveLength(1);
        expect(decodes()).toBe(1);
    });

    it.each(['local', 'remote'] as const)('carries frozen room sessions and scope through the %s bridge send', async (placement) => {
        const bridge = new RecordingBridge();
        const captured: { audience: readonly string[]; scope: StateScope | undefined; }[] = [];
        const recheck: WsCapturedRecipientEligibilityFilter = async (input) => {
            captured.push({ audience: input.candidateSessionIds, scope: input.recipientScope });
            return input.candidateSessionIds;
        };
        const fixture = await createBridgedRoomFixture(bridge, { local: recheck, socket: recheck });
        if (placement === 'remote') {
            fixture.socket.connections.clear();
        }
        const { entry } = await fixture.publish(['session']);
        await fixture.engine.runOnce();
        await expect.poll(() => bridge.published.length).toBe(1);
        if (placement === 'remote') {
            fixture.addSocket('session');
            fixture.addSocket('late');
            await bridge.subscriber?.(toPubSubMessage({ channel: 'events', publisherId: 'remote', entry, droppedSessionIds: undefined }));
        }
        expect(fixture.native.get('session')!.sent).toHaveLength(1);
        expect(fixture.native.get('late')!.sent).toEqual([]);
        expect(captured).toContainEqual({ audience: ['session'], scope: SCOPE });
        fixture.authentication.scope = { ...SCOPE, workspaceId: 'other' };
        await bridge.subscriber?.(toPubSubMessage({ channel: 'events', publisherId: 'remote', entry, droppedSessionIds: undefined }));
        expect(fixture.native.get('session')!.sent).toHaveLength(1);
    });

    it('sends an account row that names no target account only within its captured scope', async () => {
        const bridge = new RecordingBridge();
        const fixture = await createBridgedRoomFixture(bridge, PASS_THROUGH_FILTERS);
        const { entry } = await fixture.publish(['session'], 'account');
        await fixture.engine.runOnce();
        await expect.poll(() => fixture.native.get('session')!.sent.length).toBe(1);
        expect(fixture.native.get('late')!.sent).toEqual([]);

        fixture.authentication.scope = { ...SCOPE, workspaceId: 'other' };
        await bridge.subscriber?.(toPubSubMessage({ channel: 'events', publisherId: 'remote', entry, droppedSessionIds: undefined }));
        expect(fixture.native.get('session')!.sent).toHaveLength(1);

        fixture.authentication.scope = SCOPE;
        await bridge.subscriber?.(toPubSubMessage({ channel: 'events', publisherId: 'remote', entry, droppedSessionIds: undefined }));
        expect(fixture.native.get('session')!.sent).toHaveLength(2);
    });
});

/** A room fixture whose service publishes through, and subscribes to, the given bridge. */
async function createBridgedRoomFixture(
    bridge: QueueBoxPubSubBridge,
    capturedRecipientEligibilityFilters: Pick<WsCapturedRecipientEligibilityFilters, 'local' | 'socket'>
): Promise<RoomFixture> {
    const publisher = createQueueBoxPubSubOutboxPublisher({ bridge, channel: 'events', publisherId: 'local', capturedRecipientEligibilityFilters });
    const fixture = new RoomFixture(publisher);
    await installQueueBoxPubSubBridge({ publisher, wsQBoxServerService: fixture.service });
    return fixture;
}

namespace RoomFixture {
    export interface Publication {
        readonly message: ALMessage;
        readonly entry: ResourceEntry;
    }
}

class RoomFixture {
    readonly repository = new FakeRuntimeStateRepository();
    readonly socket = new JsonWebSocketServer();
    readonly native = new Map<string, TestWebSocket>();
    readonly authentication = { scope: SCOPE, expiresAtEpochMs: Date.now() + 60_000 };
    readonly stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    readonly reader = new WsOutboxProvenanceReader({ repository: this.repository, nowMs: Date.now, readPrincipalSessionIds: async () => [] });
    readonly outcomes: WsOutboxDeliveryOutcome[] = [];
    readonly retiredCompletions: Promise<PromiseSettledResult<void>[]>[] = [];
    readonly publisher: QueueBoxPubSubOutboxPublisher | undefined;
    engine = new InboxOutboxEngine();
    service: WsQueueBoxServerService;

    constructor(publisher: QueueBoxPubSubOutboxPublisher | undefined = undefined) {
        this.publisher = publisher;
        this.service = this.createService();
        for (const id of ['session', 'peer-socket', 'late']) {
            this.addSocket(id);
        }
        onTestFinished(async () => {
            this.retireTransport();
            const outcomes = (await Promise.all(this.retiredCompletions)).flat();
            vi.restoreAllMocks();
            const failure = outcomes.find((outcome) => outcome.status === 'rejected');
            if (failure?.status === 'rejected') {
                throw failure.reason;
            }
        });
    }

    addSocket(id: string): void {
        const native = new TestWebSocket(`ws://${id}`);
        native.open();
        this.native.set(id, native);
        attachTestWebSocket(this.socket, new ConnectionContext({ id, socket: native }));
    }

    createService(): WsQueueBoxServerService {
        return createDefaultWsQueueBoxServerService({
            clusterPublisher: this.publisher?.publish,
            inboundVolatileStores: undefined,
            name: 'server',
            socket: this.socket,
            outbox: this.stores.workQueue,
            outboundStores: this.stores,
            queueEngine: this.engine,
            outboundDeliveryOutcome: (outcome) => this.outcomes.push(outcome),
            targetResolver: { requiresFrozenAudience: () => false, resolveBroadcastRecipients: () => [{ peerId: 'session', connectionId: 'peer-socket' }] },
            readProducerProvenance: (message, entry) => this.reader.readProducerProvenance(message, entry),
            readAuthenticatedConnectionScope: () => this.authentication
        });
    }

    restart(): void {
        this.retireTransport();
        this.engine = new InboxOutboxEngine();
        this.service = this.createService();
    }

    private retireTransport(): void {
        // Restart can happen inside a send; cancellation is immediate and final cleanup joins it.
        this.retiredCompletions.push(Promise.allSettled([this.service.dispose(), this.engine.stop()]));
    }

    async redeliver(entry: ResourceEntry): Promise<void> {
        const completed = await this.stores.workQueue.getItem(entry.key);
        if (!completed) {
            throw new Error('Missing completed room row');
        }
        await this.stores.workQueue.replaceIfObserved(completed, { ...completed, status: EntityStatus.NEW, dequeueAudit: { attempts: 0 } });
        this.engine.wakeAfterExternalWrite(new Set([EnqueuedType.WS_OUTBOX]));
        await this.engine.runOnce();
        await expect.poll(async () => (await this.stores.workQueue.getItem(entry.key))?.status).toBe(EntityStatus.COMPLETED);
    }

    async publish(audience: readonly string[], corruption = ''): Promise<RoomFixture.Publication> {
        const broadcast = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: { topicId: 'snapshot', resourceId: 'room', contextId: 'event' },
                scope: corruption === 'broad' ? 'all' : 'room',
                typeId: 'snapshot.v1',
                resource: {},
                options: {
                    ttlMs: 30_000,
                    groupRef: ROOM,
                    ...(corruption === 'excluded' ? { exceptPeerIds: ['session'] } : {}),
                    qos: { durability: { algo: 'local-outbox' } }
                }
            }
        );
        const message: ALMessage = corruption === 'principal' || corruption === 'account'
            ? { ...broadcast, targets: { mode: 'broadcast', scope: 'principal', principalRef: ACCOUNT } }
            : broadcast;
        const raw = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        expect(decodePersistedALMessage(raw.resource)).toEqual(message);
        const entry = corruption === 'forged-canonical-key' ? { ...raw, key: { ...raw.key, topicId: 'AL_OUTBOUND_MESSAGE' } } : raw;
        const proof = createProof(
            message,
            entry,
            corruption === 'account'
                ? { kind: 'scoped-principal-broadcast', principalRef: ACCOUNT, admittedAudience: audience }
                : {
                    kind: 'scoped-room-broadcast',
                    groupRef: corruption === 'wrong-room' ? { ...ROOM, groupId: 'other' } : ROOM,
                    admittedAudience: audience
                }
        );
        if (corruption !== 'missing') {
            await this.repository.upsert({
                namespace: WS_OUTBOX_PROVENANCE_NAMESPACE,
                key: toWsOutboxProvenanceKey(entry.key),
                value: JSON.stringify(proof),
                expireAtTimestamp: proof.expiresAtMs
            });
        }
        await this.stores.workQueue.enqueue(entry);
        return { message, entry };
    }
}

/** How many times a JSON text holding this message is parsed: every AL message decode parses its row first. */
function countMessageDecodes(message: ALMessage): () => number {
    const parse = JSON.parse;
    let decodes = 0;
    vi.spyOn(JSON, 'parse').mockImplementation((text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
        const value = parse(text, reviver);
        if (value?.id?.msgId === message.id.msgId && value?.route !== undefined) {
            decodes += 1;
        }
        return value;
    });
    return () => decodes;
}

function createProof(message: ALMessage, entry: ResourceEntry, target: WsOutboxProvenance['target']): WsOutboxProvenance {
    const facts: Omit<WsOutboxProvenance, 'digest'> = {
        version: 1,
        producerKind: 'state-sync',
        queueKey: entry.key,
        typeId: entry.typeId,
        messageId: message.id.msgId,
        senderId: 'server',
        expiresAtMs: entry.audit.expiryTs.epochMilliseconds,
        target
    };
    return { ...facts, digest: computeWsOutboxProvenanceDigest(entry, facts) };
}

class RecordingBridge implements QueueBoxPubSubBridge {
    readonly published: QueueBoxPubSubMessage[] = [];
    subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1] | undefined;

    async publish(_channel: string, message: QueueBoxPubSubMessage): Promise<void> {
        this.published.push(message);
    }

    async subscribe(_channel: string, subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1]): Promise<void> {
        this.subscriber = subscriber;
    }
}
