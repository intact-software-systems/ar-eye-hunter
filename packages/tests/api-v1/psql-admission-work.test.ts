import { Temporal } from '@js-temporal/polyfill';
import {
    afterAll,
    beforeAll,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { RUNTIME_STATE_PREFIX_READ_PAGE_SIZE } from '@shared-server/al-runtime/postgres/read-runtime-state-entries-by-prefix.ts';
import { createTestALInboundControlAdmission } from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import {
    createTestALOutboundControlAdmission,
    createTestALOutboundWorkPort
} from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALPendingAckSnapshot } from '@shared/al-contracts/al-control.ts';
import type {
    ALInboundAdmissionRead,
    ALInboundAdmissionStore,
    ALInboundCommitBundle
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { toALOutboundOriginMessageKey } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import { toALOutboundMessageReference } from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import { toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { toALOutboundEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { toALOutboundPreparedFingerprint } from '@shared/alm/outbound/to-al-outbound-prepared-fingerprint.ts';
import {
    createALInboundAdmissionStore,
    createALOutboundAdmissionStore,
    newALAckControlMessage,
    newALUnicastMessage,
    normalizeALRuntimeStoreRetention,
    planALMessageHandling
} from '@shared/mod.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    createClosablePSqlAdmissionTestStorage,
    type PSqlAdmissionTestStorage
} from '../shared-server/al-runtime/postgres/create-p-sql-admission-test-storage.ts';
import {
    createOutboundMessage,
    peekOutboundWorkReadyAt,
    readOutboundTestAdmission
} from '../shared/alm/outbound-runtime-test-fixture.ts';
import { readInboundTestMessageOwner } from '../shared/alm/read-inbound-test-message-owner.ts';

import { toTestALAckPayload } from '../al-control-test-payloads.ts';
import { toTestALOutboundControlAdmission } from '../shared/alm/to-test-al-outbound-control-admission.ts';

interface IndexedRecord {
    readonly index: number;
}

interface TestPreparedOutboundSend {
    readonly kind: 'send';
    readonly msgId: string;
}

let storage: PSqlAdmissionTestStorage;

beforeAll(async () => {
    storage = await createClosablePSqlAdmissionTestStorage();
});

afterAll(async () => await storage?.sql.close());

describe('PostgreSQL inbound admission', () => {
    it('lists prefix rows through runtime-state pages when available', async () => {
        const { sql, repository } = storage;
        const namespace = 'psql-test:inbound:paged-list';
        const backend = new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now });
        const prefix = 'effect:';
        const total = RUNTIME_STATE_PREFIX_READ_PAGE_SIZE + 2;

        for (let index = 0; index < total; index++) {
            await repository.upsert(
                { namespace, key: `${prefix}${String(index).padStart(6, '0')}`, value: JSON.stringify({ index }), expireAtTimestamp: Date.now() + 60_000 }
            );
        }
        await repository.upsert(
            { namespace, key: 'other:000001', value: JSON.stringify({ index: -1 }), expireAtTimestamp: Date.now() + 60_000 }
        );

        const values = await backend.list(prefix, decodeIndexedRecord);

        expect(values).toHaveLength(total);
        expect(values[0]).toEqual({
            key: 'effect:000000',
            value: { index: 0 }
        });
        expect(values.at(-1)).toEqual({
            key: `effect:${String(total - 1).padStart(6, '0')}`,
            value: { index: total - 1 }
        });
    });

    it('returns a read-only admission result without opening a SQL transaction', async () => {
        const { sql } = storage;
        const backend = new PSqlAdmissionWorkBackend({ sql, namespace: 'psql-test:read-only', nowMs: Date.now });
        const begin = vi.spyOn(sql, 'begin').mockRejectedValue(new Error('A read-only result must not begin a write'));
        onTestFinished(() => begin.mockRestore());

        await expect(backend.write((read) => read.read('missing', decodeIndexedRecord))).resolves.toBeUndefined();
    });

    it('conditionally admits message provenance and rejects the original stale candidate', async () => {
        const { sql, repository } = storage;
        const namespace = 'psql-test:inbound:admission';
        const store = createALInboundAdmissionStore({
            nowMs: Date.now,
            namespace,
            backend: new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now }),
            orderingTrackTtlMs: 5 * 60_000,
            supersedenceTrackTtlMs: 5 * 60_000,
            retention: normalizeALRuntimeStoreRetention(),
            maxOrderingTracks: undefined,
            maxDeliveredMarkers: undefined
        });

        const candidate = {
            admissionExpiresAtMs: null,
            senderId: 'peer-1',
            observations: (await readIncoming(store)).observations,
            mutations: [
                {
                    kind: 'set-msg-owner',
                    value: {
                        msgId: 'msg-1',
                        senderId: 'peer-1',
                        source: { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
                        supersedenceKey: null,
                        deliveredLocally: true
                    },
                    expireAtTimestamp: Date.now() + 60_000
                }
            ],
            durableEffects: []
        } satisfies ALInboundCommitBundle;

        expect(await store.commitBundle(candidate)).toBe('committed');
        expect(await store.commitBundle(candidate)).toBe('conflict');
        const owner = await repository.findEntry(namespace, `${namespace}:msg-owner:msg-1:peer-1`);
        expect(JSON.parse(owner!.value)).toMatchObject({ msgId: 'msg-1', senderId: 'peer-1' });
        expect(await repository.findEntry(namespace, `${namespace}:version:peer-1`)).toBeUndefined();
    });

    // A row written before the relay recorded recipients outside the audience has no such list; it still decodes.
    it.each<[string, Partial<ALPendingAckSnapshot>]>([
        ['a current relay row', { outsideAudiencePeerIds: [] }],
        ['a relay row written before the outside-audience list', {}]
    ])('records inbound receipt progress on %s while retaining message provenance', async (shape, outside) => {
        const { sql, repository } = storage;
        const namespace = `psql-test:inbound:receipt-progress:${shape.length}`;
        const backend = new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now });
        const store = createALInboundAdmissionStore({
            nowMs: Date.now,
            namespace,
            backend,
            orderingTrackTtlMs: 5 * 60_000,
            supersedenceTrackTtlMs: 5 * 60_000,
            retention: normalizeALRuntimeStoreRetention(),
            maxOrderingTracks: undefined,
            maxDeliveredMarkers: undefined
        });
        const expireAtTimestamp = Date.now() + 60_000;

        await store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: 'peer-1',
            observations: (await readIncoming(store)).observations,
            mutations: [
                {
                    kind: 'set-msg-owner',
                    value: {
                        msgId: 'msg-1',
                        senderId: 'peer-1',
                        source: { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
                        supersedenceKey: null,
                        deliveredLocally: true
                    },
                    expireAtTimestamp
                },
                {
                    kind: 'set-control-pending',
                    msgId: 'msg-1',
                    senderId: 'peer-1',
                    value: {
                        kind: 'pending',
                        value: {
                            toPeerId: 'peer-1',
                            status: 'subtree-complete',
                            localReady: false,
                            expectedFromPeerIds: ['peer-2'],
                            ackedFromPeerIds: [],
                            ...outside,
                            carrier: 'ws'
                        } as ALPendingAckSnapshot
                    },
                    expireAtTimestamp
                },
                {
                    kind: 'set-control-owners',
                    msgId: 'msg-1',
                    value: { ambiguous: false, values: [{ peerId: 'peer-2', senderId: 'peer-1' }] },
                    expireAtTimestamp
                }
            ],
            durableEffects: []
        });
        const admitted = await createTestALInboundControlAdmission({
            carrier: 'ws',
            admissionStore: store,
            workQueue: backend.workQueue,
            nowMs: Date.now,
            newControlId: () => 'generated-control'
        }).admit(
            newALAckControlMessage(
                { v: 4, msgId: 'ack-msg-1', ts: 1, senderId: 'peer-2', traceId: 'trace-psql-admission-work' },
                toTestALAckPayload({
                    ackedMsgId: 'msg-1',
                    originPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-2',
                    fromPeerId: 'peer-2',
                    toPeerId: 'self',
                    status: 'delivered',
                    observedAtEpochMs: 1,
                    carrier: 'ws'
                })
            ),
            { kind: 'ws-client', peerId: 'peer-2', authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } }
        );

        expect(admitted).toMatchObject({ kind: 'committed', acceptance: { handled: true } });
        const pending = await repository.findEntry(namespace, `${namespace}:control:pending:msg-1:peer-1`);
        expect(JSON.parse(pending!.value)).toMatchObject({ value: { ackedFromPeerIds: ['peer-2'] } });
        const owner = await readInboundTestMessageOwner({ backend, namespace, msgId: 'msg-1', senderId: 'peer-1' });
        expect(owner?.source).toEqual({ kind: 'ws-client', peerId: 'peer-1', authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } });

        const ackEntry = await repository.findEntry(namespace, `${namespace}:control:acks:msg-1:peer-1`);
        expect(ackEntry).toBeDefined();
    });
});

describe('PostgreSQL outbound admission', () => {
    it('conditionally advances sender version and persists durable effects in one commit', async () => {
        const { sql, repository } = storage;
        const namespace = 'psql-test:outbound:admission';
        const backend = new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now });
        const store = createALOutboundAdmissionStore({
            decodePrepared: decodePreparedOutboundSend,
            nowMs: Date.now,
            namespace,
            canonicalScope: namespace,
            backend,
            supersedenceTrackTtlMs: 5 * 60_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        // A message that holds a place on its track: its commit fences on the sender version, which it advances.
        const msg: ALMessage = { ...createOutboundMessage('msg-outbound-1'), ordering: { orderingKey: 'conversation', epoch: 1, seq: 1 } };
        const bundle = await readOutboundTestAdmission({
            store: store,
            message: msg,
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        const prepared = {
            kind: 'send',
            msgId: msg.id.msgId
        } satisfies TestPreparedOutboundSend;
        const preparedFingerprint = toALOutboundPreparedFingerprint(prepared);
        const effectId = toALOutboundEffectId([
            'send',
            msg.id.msgId,
            'immediate',
            'initial',
            0,
            preparedFingerprint
        ]);

        const status = await store.commitBundle({
            ...bundle,
            durableEffects: [
                {
                    effectId,
                    expireAtTimestamp: msg.constraints!.expiresAtMs,
                    payload: {
                        kind: 'send-prepared',
                        message: toALOutboundMessageReference(store.canonicalScope, bundle.canonicalEntry!, msg),
                        attemptIdentity: 'initial',
                        sentPositions: null,
                        servedRecipientPeerIds: null,
                        prepared,
                        preparedFingerprint,
                        phase: 'immediate'
                    }
                }
            ]
        });

        expect(status).toBe('committed');
        const versionEntry = await repository.findEntry(namespace, `${namespace}:version:self`);
        expect(JSON.parse(versionEntry!.value)).toEqual({
            senderId: 'self',
            version: 1
        });

        const workKey = toALOutboundWorkKey(namespace, effectId);
        const effectEntry = await backend.workQueue.getItem(workKey);
        expect(effectEntry).toMatchObject({ status: EntityStatus.NEW, dequeueAudit: { attempts: 0 } });
        expect(JSON.parse(effectEntry!.resource)).toMatchObject({
            namespace,
            effectId,
            payload: {
                kind: 'send-prepared'
            }
        });

        const stores = { admissionStore: store, workQueue: backend.workQueue };
        const port = createTestALOutboundWorkPort({ ...stores, nowMs: Date.now });
        const claimed = await port.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() });

        expect(claimed).toHaveLength(1);
        expect((await store.readWorkSnapshot(claimed[0]!.entry, undefined)).effectId).toBe(effectId);
        await port.releaseAll([{ claim: claimed[0]!, outcome: { status: 'completed' } }]);
        expect(await backend.workQueue.getItem(workKey)).toMatchObject({ status: EntityStatus.COMPLETED });
        expect(await peekOutboundWorkReadyAt(backend.workQueue, namespace)).toBeUndefined();
    });

    it('moves the version of the acknowledged message, and not its sender version, when accepting a control', async () => {
        const { sql, repository } = storage;
        const namespace = 'psql-test:outbound:control-ack';
        const backend = new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now });
        const store = createALOutboundAdmissionStore({
            decodePrepared: decodePreparedOutboundSend,
            nowMs: Date.now,
            namespace,
            canonicalScope: namespace,
            backend,
            supersedenceTrackTtlMs: 5 * 60_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        const control = createTestALOutboundControlAdmission({
            admissionStore: store,
            workQueue: backend.workQueue,
            nowMs: Date.now,
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' }
        });
        // A message that holds a place on its track, so its admission gives the sender a version an ACK must not move.
        const msg: ALMessage = { ...createOutboundMessage('msg-outbound-ack'), ordering: { orderingKey: 'conversation', epoch: 1, seq: 1 } };

        const bundle = await readOutboundTestAdmission({
            store: store,
            message: msg,
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        await store.commitBundle({
            ...bundle,
            mutations: [
                ...bundle.mutations,
                {
                    kind: 'set-pending-ack',
                    originPeerId: msg.id.senderId,
                    snapshot: {
                        msgId: msg.id.msgId,
                        mode: 'hop',
                        expectedPeerIds: ['peer-1'],
                        ackedPeerIds: [],
                        outsideAudiencePeerIds: [],
                        refusedPeers: [],
                        timeoutMs: 2_000,
                        maxAttempts: 3,
                        attempts: 0,
                        deadlineAtMs: Date.now() + 2_000,
                        firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
                    },
                    expireAtTimestamp: Date.now() + 30_000
                }
            ],
            durableEffects: []
        });
        const acceptance = await control.admit(
            toTestALOutboundControlAdmission(
                newALAckControlMessage(
                    { v: 4, msgId: 'ack-outbound-message', ts: 1, senderId: 'peer-1', traceId: 'trace-psql-admission-work' },
                    toTestALAckPayload({
                        ackedMsgId: msg.id.msgId,
                        originPeerId: 'self',
                        logicalRecipientPeerId: 'peer-1',
                        fromPeerId: 'peer-1',
                        toPeerId: 'self',
                        status: 'delivered',
                        observedAtEpochMs: 1,
                        carrier: 'ws'
                    })
                ),
                'peer',
                undefined
            )
        );

        expect(acceptance).toEqual({ kind: 'committed' });
        const versionEntry = await repository.findEntry(namespace, `${namespace}:version:self`);
        expect(JSON.parse(versionEntry!.value)).toEqual({ senderId: 'self', version: 1 });
        const messageVersionEntry = await repository.findEntry(
            namespace,
            toALOutboundOriginMessageKey({ row: 'msg-version', namespace, originPeerId: 'self', msgId: msg.id.msgId })
        );
        expect(JSON.parse(messageVersionEntry!.value)).toEqual({ msgId: msg.id.msgId, version: 2 });

        const ackEntry = await repository.findEntry(
            namespace,
            `${namespace}:control:acks:${msg.id.msgId}`
        );
        expect(ackEntry).toBeDefined();
    });

    it('wires PostgreSQL outbound admission into the server runtime store factory', async () => {
        const { createDefaultPSqlALOutboundRuntimeStores } = await import(
            '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts'
        );
        const { repository } = storage;
        const namespace = 'psql-test:factory';
        const stores = createDefaultPSqlALOutboundRuntimeStores({
            namespace,
            repository,
            decodePrepared: decodePreparedOutboundSend
        });
        const msg = createOutboundMessage('msg-factory');

        expect(stores.admissionStore).toBeDefined();
        await stores.admissionStore.commitBundle({
            senderId: 'self',
            expectedVersion: undefined,
            fencesSender: true,
            message: { originPeerId: 'self', msgId: msg.id.msgId, expectedVersion: undefined, expiresAtMs: undefined },
            mutations: [
                {
                    kind: 'set-msg-owner',
                    msgId: msg.id.msgId,
                    senderId: 'self'
                }
            ],
            durableEffects: [],
            endedTimeoutEffectIds: [],
            endedSends: []
        });

        const admissionNamespace = `${namespace}:outbound:admission`;
        const versionEntry = await repository.findEntry(
            admissionNamespace,
            `${admissionNamespace}:version:self`
        );
        expect(JSON.parse(versionEntry!.value)).toEqual({
            senderId: 'self',
            version: 1
        });
    });
});

function decodeIndexedRecord(value: unknown): IndexedRecord {
    if (
        typeof value !== 'object' || value === null ||
        !('index' in value) || typeof value.index !== 'number' || !Number.isSafeInteger(value.index)
    ) {
        throw new TypeError('Stored indexed record must contain an integer index');
    }
    return { index: value.index };
}

function decodePreparedOutboundSend(value: unknown, msg: ALMessage): TestPreparedOutboundSend {
    if (
        typeof value !== 'object' || value === null ||
        !('kind' in value) || value.kind !== 'send' ||
        !('msgId' in value) || value.msgId !== msg.id.msgId
    ) {
        throw new TypeError('Stored prepared send must match its outbound message');
    }
    return { kind: value.kind, msgId: value.msgId };
}

async function readIncoming(store: ALInboundAdmissionStore): Promise<ALInboundAdmissionRead> {
    const original = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'peer-1',
        route: { topicId: 'chat', resourceId: 'msg-1', contextId: 'self' },
        toPeerId: 'self',
        typeId: 'chat',
        resource: {}
    });
    const msg = { ...original, id: { ...original.id, msgId: 'msg-1' } };
    const nowMs = Date.now();
    return await store.readIncomingMessage({
        selfPeerId: 'self',
        orderingObserver: 'addressed',
        msg,
        source: { kind: 'ws-client', peerId: msg.id.senderId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
        nowMs,
        prePlan: planALMessageHandling(msg, { selfPeerId: 'self', nowMs })
    });
}
