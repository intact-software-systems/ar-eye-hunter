import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it
} from 'vitest';

import { toDomain } from '@shared-server/queuebox/postgres/resource-inbox-row-codec.ts';
import { computeSha256CanonicalJson } from '@shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts';
import {
    computeWsOutboxProvenanceDigest,
    computeWsOutboxProvenanceRecord,
    decodeWsOutboxProvenance,
    toWsOutboxProvenanceKey,
    WS_OUTBOX_PROVENANCE_NAMESPACE,
    WsOutboxProvenanceReader,
    type WsOutboxProvenance
} from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import {
    newALBroadcastMessage,
    newALPrincipalBroadcastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import {
    EntityStatus,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';

interface WsOutboxMessageRow {
    readonly message: ALMessage;
    readonly entry: ResourceEntry;
}

interface WsOutboxProvenanceFixture extends WsOutboxMessageRow {
    readonly proof: WsOutboxProvenance;
    readonly repository: FakeRuntimeStateRepository;
    readonly reader: WsOutboxProvenanceReader;
    readonly key: string;
}

describe('row-bound WS producer provenance', () => {
    it('serializes the exact accepted proof and keeps the row digest binding', async () => {
        const fixture = await createFixture(['peer']);
        const record = computeWsOutboxProvenanceRecord({
            entry: fixture.entry,
            message: fixture.message,
            producerKind: fixture.proof.producerKind,
            target: fixture.proof.target,
            expiresAtMs: fixture.proof.expiresAtMs
        });
        expect(record).toEqual({
            namespace: WS_OUTBOX_PROVENANCE_NAMESPACE,
            key: fixture.key,
            value: JSON.stringify(fixture.proof),
            expireAtTimestamp: fixture.proof.expiresAtMs
        });
        await fixture.repository.upsert({ namespace: record.namespace, key: record.key, value: record.value, expireAtTimestamp: record.expireAtTimestamp });
        await expect(fixture.reader.readProducerProvenance(fixture.message, fixture.entry)).resolves.toEqual({
            admittedAudience: ['peer'],
            recipientScope: { applicationId: 'app', workspaceId: 'workspace' }
        });
        const forgedMessage = { ...fixture.message, payload: { ...fixture.message.payload, resource: '{"forged":true}' } };
        const forgedEntry = { ...fixture.entry, resource: JSON.stringify(forgedMessage) };
        await expect(fixture.reader.readProducerProvenance(forgedMessage, forgedEntry)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it.each(['applicationId', 'workspaceId'] as const)('rejects a principal proof whose room differs in %s even with a valid digest', async (field) => {
        const fixture = await createPrincipalRoomFixture(field);
        await expect(fixture.reader.readProducerProvenance(fixture.message, fixture.entry))
            .rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('uses the matching room scope and preserves the private proof audience', async () => {
        const fixture = await createPrincipalRoomFixture(null);
        expect(await fixture.reader.readProducerProvenance(fixture.message, fixture.entry))
            .toEqual({ admittedAudience: ['alice-session'], recipientScope: undefined });
    });

    it('encodes every queue key component injectively', () => {
        const keys = [
            { topicId: 'a/b', resourceId: 'c', contextId: 'd' },
            { topicId: 'a', resourceId: 'b/c', contextId: 'd' },
            { topicId: 'a', resourceId: 'b', contextId: 'c/d' },
            { topicId: '', resourceId: '%2F', contextId: 'null' },
            { topicId: 'null', resourceId: '/', contextId: '' }
        ].map(toWsOutboxProvenanceKey);
        expect(new Set(keys).size).toBe(5);
        expect(keys[0]).toBe('v1:["a/b","c","d"]');
    });

    it('reads the proofs of rows verified in one turn in one batch read, and a missing proof fails only its row', async () => {
        const repository = new FakeRuntimeStateRepository();
        const rows = await Promise.all(['proved-1', 'proved-2'].map((resourceId) => writeWorldFanoutProof(repository, resourceId)));
        const unproved = toWorldFanoutRow('unproved');
        const reads: string[] = [];
        const reader = new WsOutboxProvenanceReader({
            repository: {
                findEntry: (namespace, key) => {
                    reads.push('find');
                    return repository.findEntry(namespace, key);
                },
                readRuntimeStateBatch: (selectors) => {
                    reads.push(`batch:${selectors.length}`);
                    return repository.readRuntimeStateBatch(selectors);
                }
            },
            nowMs: Date.now,
            readPrincipalSessionIds: async () => []
        });

        const settled = await Promise.allSettled(
            [...rows, unproved].map(({ message, entry }) => reader.readProducerProvenance(message, entry))
        );

        expect(settled.slice(0, 2)).toEqual(rows.map(() => ({
            status: 'fulfilled',
            value: {
                admittedAudience: undefined,
                recipientScope: { applicationId: 'app', workspaceId: 'workspace' },
                broadWorld: true
            }
        })));
        expect(settled[2]).toMatchObject({ status: 'rejected', reason: expect.any(ALAdmissionCorruptionError) });
        expect(reads).toEqual(['batch:3']);
    });

    it('verifies a CRDT world fanout as scoped subscriber-local delivery', async () => {
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: {
                    topicId: 'app.crdt',
                    resourceId: 'crdt-update',
                    contextId: 'app'
                },
                scope: 'world',
                typeId: 'rallar.crdt.update.v1',
                resource: {},
                options: { ttlMs: 30_000 }
            }
        );
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        const facts = {
            version: 1 as const,
            producerKind: 'crdt' as const,
            queueKey: entry.key,
            typeId: entry.typeId,
            messageId: message.id.msgId,
            senderId: message.id.senderId,
            expiresAtMs: entry.audit.expiryTs.epochMilliseconds,
            target: {
                kind: 'scoped-world-broadcast' as const,
                scope: { applicationId: 'app', workspaceId: 'workspace' }
            }
        };
        const proof = { ...facts, digest: computeWsOutboxProvenanceDigest(entry, facts) };
        const repository = new FakeRuntimeStateRepository();
        await repository.upsert(
            {
                namespace: WS_OUTBOX_PROVENANCE_NAMESPACE,
                key: toWsOutboxProvenanceKey(entry.key),
                value: JSON.stringify(proof),
                expireAtTimestamp: proof.expiresAtMs
            }
        );
        const reader = new WsOutboxProvenanceReader({ repository, nowMs: Date.now, readPrincipalSessionIds: async () => [] });

        expect(await reader.readProducerProvenance(message, entry)).toEqual({
            admittedAudience: undefined,
            recipientScope: { applicationId: 'app', workspaceId: 'workspace' },
            broadWorld: true
        });
    });

    it('binds a CRDT principal fanout to its logical principal and frozen sessions', async () => {
        const message = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: {
                    topicId: 'principal.crdt',
                    resourceId: 'crdt-update',
                    contextId: 'alice'
                },
                toPeerId: 'alice',
                typeId: 'rallar.crdt.update.v1',
                resource: {},
                options: { ttlMs: 30_000 }
            }
        );
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        const facts = {
            version: 1 as const,
            producerKind: 'crdt' as const,
            queueKey: entry.key,
            typeId: entry.typeId,
            messageId: message.id.msgId,
            senderId: message.id.senderId,
            expiresAtMs: entry.audit.expiryTs.epochMilliseconds,
            target: {
                kind: 'scoped-principal-unicast' as const,
                peerId: 'alice',
                principalRef: { applicationId: 'app', workspaceId: 'workspace', principalId: 'alice' },
                admittedAudience: ['alice-session']
            }
        };
        const proof = { ...facts, digest: computeWsOutboxProvenanceDigest(entry, facts) };
        const repository = new FakeRuntimeStateRepository();
        await repository.upsert(
            {
                namespace: WS_OUTBOX_PROVENANCE_NAMESPACE,
                key: toWsOutboxProvenanceKey(entry.key),
                value: JSON.stringify(proof),
                expireAtTimestamp: proof.expiresAtMs
            }
        );
        const reader = new WsOutboxProvenanceReader({ repository, nowMs: Date.now, readPrincipalSessionIds: async () => [] });

        expect(await reader.readProducerProvenance(message, entry)).toEqual({
            admittedAudience: ['alice-session'],
            recipientScope: { applicationId: 'app', workspaceId: 'workspace' },
            principalTargetId: 'alice'
        });
    });

    it.each([{ audience: ['peer'] }, { audience: [] }])('preserves frozen audience $audience and ignores mutable queue metadata', async ({ audience }) => {
        const fixture = await createFixture(audience);
        const entry = {
            ...fixture.entry,
            status: EntityStatus.RESERVED,
            dequeueAudit: { attempts: 7, startTs: Temporal.Now.instant() },
            db: { id: 'database-id' }
        };
        expect(await fixture.reader.readProducerProvenance(fixture.message, entry))
            .toEqual({ admittedAudience: audience, recipientScope: { applicationId: 'app', workspaceId: 'workspace' } });
    });

    it.each(['missing', 'malformed', 'version', 'producer', 'key', 'message', 'target', 'scope', 'digest', 'expired'] as const)(
        'rejects %s provenance even when the row otherwise matches',
        async (corruption) => {
            const fixture = await createFixture(['peer']);
            const proof = { ...fixture.proof };
            if (corruption === 'missing') {
                await fixture.repository.deleteByKey(WS_OUTBOX_PROVENANCE_NAMESPACE, fixture.key);
            }
            else {
                const value = corruption === 'malformed' ? '{}' : JSON.stringify({
                    ...proof,
                    ...(corruption === 'version' ? { version: 2 } : {}),
                    ...(corruption === 'producer' ? { producerKind: 'arbitrary' } : {}),
                    ...(corruption === 'key' ? { queueKey: { ...proof.queueKey, contextId: 'wrong' } } : {}),
                    ...(corruption === 'message' ? { messageId: 'another-message' } : {}),
                    ...(corruption === 'target' ? { target: { ...proof.target, peerId: 'another-peer' } } : {}),
                    ...(corruption === 'scope' ? { target: { ...proof.target, scope: { applicationId: 'app' } } } : {}),
                    ...(corruption === 'digest' ? { digest: '0'.repeat(64) } : {}),
                    ...(corruption === 'expired' ? { expiresAtMs: 1 } : {})
                });
                await fixture.repository.upsert({ namespace: WS_OUTBOX_PROVENANCE_NAMESPACE, key: fixture.key, value, expireAtTimestamp: proof.expiresAtMs });
            }
            await expect(fixture.reader.readProducerProvenance(fixture.message, fixture.entry)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        }
    );

    it.each(['resource', 'type', 'createdBy', 'createdTs', 'date', 'expiry'] as const)('binds immutable row %s', async (field) => {
        const fixture = await createFixture(['peer']);
        const entry = {
            ...fixture.entry,
            ...(field === 'resource' ? { resource: `${fixture.entry.resource} ` } : {}),
            ...(field === 'type' ? { typeId: 'OTHER' } : {}),
            audit: {
                ...fixture.entry.audit,
                ...(field === 'createdBy' ? { createdBy: 'another-owner' } : {}),
                ...(field === 'createdTs' ? { createdTs: fixture.entry.audit.createdTs.add({ nanoseconds: 1 }) } : {}),
                ...(field === 'date' ? { date: fixture.entry.audit.date.add({ nanoseconds: 1 }) } : {}),
                ...(field === 'expiry' ? { expiryTs: fixture.entry.audit.expiryTs.add({ milliseconds: 1 }) } : {})
            }
        };
        await expect(fixture.reader.readProducerProvenance(fixture.message, entry)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('rejects independently invalid target identity even with a recomputed digest', async () => {
        const fixture = await createFixture(['peer']);
        const candidate = { ...fixture.proof, target: { ...fixture.proof.target, peerId: 'wrong-peer', admittedAudience: ['wrong-peer'] } };
        const proof = { ...candidate, digest: computeWsOutboxProvenanceDigest(fixture.entry, candidate) };
        await fixture.repository.upsert({
            namespace: WS_OUTBOX_PROVENANCE_NAMESPACE,
            key: fixture.key,
            value: JSON.stringify(proof),
            expireAtTimestamp: proof.expiresAtMs
        });
        await expect(fixture.reader.readProducerProvenance(fixture.message, fixture.entry)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('round-trips epoch-millisecond producer audit facts through the PostgreSQL row codec', async () => {
        const fixture = await createFixture(['peer']);
        const createdTs = Temporal.Instant.fromEpochMilliseconds(Date.now()).toZonedDateTimeISO('UTC').toPlainDateTime();
        const entry = { ...fixture.entry, audit: { ...fixture.entry.audit, createdTs, date: createdTs.toPlainTime() } };
        const proof = { ...fixture.proof, digest: computeWsOutboxProvenanceDigest(entry, fixture.proof) };
        await fixture.repository.upsert({
            namespace: WS_OUTBOX_PROVENANCE_NAMESPACE,
            key: fixture.key,
            value: JSON.stringify(proof),
            expireAtTimestamp: proof.expiresAtMs
        });
        const decoded = toDomain({
            ri_row_id: 1n,
            ri_resource_id: entry.key.resourceId,
            ri_topic_id: entry.key.topicId,
            fk_ext_bank_id: entry.key.contextId,
            ri_resource: entry.resource,
            ri_type_id: entry.typeId,
            ri_status: 'RESERVED',
            ri_attempts: 4n,
            system_date: createdTs.toPlainDate().toString(),
            created_by: entry.audit.createdBy,
            created_ts: createdTs.toString({ fractionalSecondDigits: 6 }),
            expire_ts: entry.audit.expiryTs.toZonedDateTimeISO('UTC').toPlainDateTime().toString({ fractionalSecondDigits: 6 }),
            start_ts: createdTs.toString({ fractionalSecondDigits: 6 }),
            end_ts: null,
            next_ts: null
        });
        expect(await fixture.reader.readProducerProvenance(fixture.message, decoded))
            .toEqual({ admittedAudience: ['peer'], recipientScope: { applicationId: 'app', workspaceId: 'workspace' } });
    });
});

describe('admitted connections of a WS producer proof', () => {
    const peerConnection = { generationId: 'generation-1', generationVersion: 2 };

    it('decodes a proof without admitted connections to a proof with no such key', async () => {
        const { proof } = await createFixture(['peer']);
        const decoded = decodeWsOutboxProvenance(JSON.parse(JSON.stringify(proof)));
        expect(decoded).toEqual(proof);
        expect(Object.keys(decoded)).not.toContain('admittedConnections');
    });

    it('decodes the connection of each admitted session it names', async () => {
        const { proof } = await createFixture(['peer', 'other']);
        const stored = { ...proof, admittedConnections: { peer: peerConnection } };
        expect(decodeWsOutboxProvenance(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
    });

    it.each([
        { fault: 'a list in place of the record', value: [peerConnection], refusal: 'Stored admission value must be a plain record' },
        { fault: 'an empty record', value: {}, refusal: 'WS producer provenance names no admitted connection' },
        { fault: 'a session outside the admitted audience', value: { stranger: peerConnection }, refusal: 'Persisted AL section has unknown fields' },
        {
            fault: 'a connection with an extra field',
            value: { peer: { ...peerConnection, connectionId: 'c' } },
            refusal: 'Persisted AL section has unknown fields'
        },
        {
            fault: 'a connection without a generation version',
            value: { peer: { generationId: 'generation-1' } },
            refusal: 'Persisted AL section is missing mandatory fields'
        },
        { fault: 'a connection that is not a record', value: { peer: 'generation-1' }, refusal: 'Stored admission value must be a plain record' },
        { fault: 'an empty generation id', value: { peer: { ...peerConnection, generationId: '' } }, refusal: 'Stored admission identifier is invalid' },
        {
            fault: 'a generation version of zero',
            value: { peer: { ...peerConnection, generationVersion: 0 } },
            refusal: 'WS producer provenance connection generation version must be at least 1'
        },
        {
            fault: 'a fractional generation version',
            value: { peer: { ...peerConnection, generationVersion: 1.5 } },
            refusal: 'Stored admission counter or timestamp is invalid'
        },
        {
            fault: 'a generation version that is not a number',
            value: { peer: { ...peerConnection, generationVersion: '2' } },
            refusal: 'Stored admission counter or timestamp is invalid'
        },
        { fault: 'a null in place of the record', value: null, refusal: 'Stored admission value must be a plain record' }
    ])('refuses $fault', async ({ value, refusal }) => {
        const { proof } = await createFixture(['peer']);
        expect(() => decodeWsOutboxProvenance({ ...proof, admittedConnections: { peer: peerConnection } })).not.toThrow();
        expect(() => decodeWsOutboxProvenance({ ...proof, admittedConnections: value })).toThrow(new TypeError(refusal));
    });

    it.each([
        { kind: 'scoped-world-broadcast', target: { kind: 'scoped-world-broadcast', scope: { applicationId: 'app', workspaceId: 'workspace' } } },
        {
            kind: 'scoped-account-view',
            target: { kind: 'scoped-account-view', principalRef: { applicationId: 'app', workspaceId: 'workspace', principalId: 'alice' } }
        }
    ])('refuses admitted connections on a $kind target, which freezes no audience', async ({ target }) => {
        const { proof } = await createFixture(['peer']);
        expect(() => decodeWsOutboxProvenance({ ...proof, target })).not.toThrow();
        expect(() => decodeWsOutboxProvenance({ ...proof, target, admittedConnections: { peer: peerConnection } }))
            .toThrow(new TypeError('WS producer provenance names connections without a frozen audience'));
    });

    it('keeps the digest of a proof without admitted connections unchanged', async () => {
        const { entry, proof } = await createFixture(['peer']);
        const { digest, ...facts } = proof;
        expect(digest).toBe(computeSha256CanonicalJson({
            ...facts,
            row: {
                key: entry.key,
                typeId: entry.typeId,
                resource: entry.resource,
                audit: {
                    date: entry.audit.date.toString(),
                    createdBy: entry.audit.createdBy,
                    createdTs: entry.audit.createdTs.toString(),
                    expiryTs: entry.audit.expiryTs.toString()
                }
            }
        }));
    });

    it('binds the admitted connections into the digest', async () => {
        const { entry, proof } = await createFixture(['peer']);
        const digests = [
            proof,
            { ...proof, admittedConnections: { peer: peerConnection } },
            { ...proof, admittedConnections: { peer: { ...peerConnection, generationVersion: 3 } } },
            { ...proof, admittedConnections: { peer: { ...peerConnection, generationId: 'generation-2' } } }
        ].map((candidate) => computeWsOutboxProvenanceDigest(entry, candidate));
        expect(new Set(digests).size).toBe(4);
    });

    it('reads a stored proof carrying admitted connections as the same producer authority as one without', async () => {
        const fixture = await createFixture(['peer']);
        const withoutConnections = await fixture.reader.readProducerProvenance(fixture.message, fixture.entry);
        const candidate = { ...fixture.proof, admittedConnections: { peer: peerConnection } };
        await storeProof(fixture, { ...candidate, digest: computeWsOutboxProvenanceDigest(fixture.entry, candidate) });

        expect(await fixture.reader.readProducerProvenance(fixture.message, fixture.entry)).toEqual(withoutConnections);
        expect(withoutConnections).toEqual({ admittedAudience: ['peer'], recipientScope: { applicationId: 'app', workspaceId: 'workspace' } });
    });

    it.each([
        { change: 'altered', stored: { admittedConnections: { peer: { ...peerConnection, generationVersion: 3 } } } },
        { change: 'removed', stored: {} }
    ])('fails verification when the admitted connections are $change after digesting', async ({ stored }) => {
        const fixture = await createFixture(['peer']);
        const admittedConnections = { peer: peerConnection };
        const { digest: _digest, ...facts } = fixture.proof;
        const digest = computeWsOutboxProvenanceDigest(fixture.entry, { ...facts, admittedConnections });
        await storeProof(fixture, { ...facts, ...stored, digest });

        await expect(fixture.reader.readProducerProvenance(fixture.message, fixture.entry)).rejects.toMatchObject({
            name: 'ALAdmissionCorruptionError',
            cause: { message: 'WS producer provenance digest differs from its exact row' }
        });
    });

    it('fails verification when admitted connections are added to a proof digested without them', async () => {
        const fixture = await createFixture(['peer']);
        await storeProof(fixture, { ...fixture.proof, admittedConnections: { peer: peerConnection } });

        await expect(fixture.reader.readProducerProvenance(fixture.message, fixture.entry)).rejects.toMatchObject({
            name: 'ALAdmissionCorruptionError',
            cause: { message: 'WS producer provenance digest differs from its exact row' }
        });
    });
});

async function storeProof(fixture: WsOutboxProvenanceFixture, proof: WsOutboxProvenance): Promise<void> {
    await fixture.repository.upsert({
        namespace: WS_OUTBOX_PROVENANCE_NAMESPACE,
        key: fixture.key,
        value: JSON.stringify(proof),
        expireAtTimestamp: proof.expiresAtMs
    });
}

function toWorldFanoutRow(resourceId: string): WsOutboxMessageRow {
    const message = newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route: { topicId: 'app.crdt', resourceId, contextId: 'app' },
            scope: 'world',
            typeId: 'rallar.crdt.update.v1',
            resource: {},
            options: { ttlMs: 30_000 }
        }
    );
    return { message, entry: QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant()) };
}

async function writeWorldFanoutProof(
    repository: FakeRuntimeStateRepository,
    resourceId: string
): Promise<WsOutboxMessageRow> {
    const row = toWorldFanoutRow(resourceId);
    const facts = {
        version: 1 as const,
        producerKind: 'crdt' as const,
        queueKey: row.entry.key,
        typeId: row.entry.typeId,
        messageId: row.message.id.msgId,
        senderId: row.message.id.senderId,
        expiresAtMs: row.entry.audit.expiryTs.epochMilliseconds,
        target: { kind: 'scoped-world-broadcast' as const, scope: { applicationId: 'app', workspaceId: 'workspace' } }
    };
    const proof = { ...facts, digest: computeWsOutboxProvenanceDigest(row.entry, facts) };
    await repository.upsert({
        namespace: WS_OUTBOX_PROVENANCE_NAMESPACE,
        key: toWsOutboxProvenanceKey(row.entry.key),
        value: JSON.stringify(proof),
        expireAtTimestamp: proof.expiresAtMs
    });
    return row;
}

async function createFixture(admittedAudience: readonly string[]): Promise<WsOutboxProvenanceFixture> {
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server',
        route: { topicId: 'snapshot', contextId: 'request', resourceId: 'page' },
        toPeerId: 'peer',
        typeId: 'snapshot.v1',
        resource: {},
        options: {
            ttlMs: 30_000
        }
    });
    const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
    const facts: Omit<WsOutboxProvenance, 'digest'> = {
        version: 1,
        producerKind: 'state-sync',
        queueKey: entry.key,
        typeId: entry.typeId,
        messageId: message.id.msgId,
        senderId: message.id.senderId,
        expiresAtMs: entry.audit.expiryTs.epochMilliseconds,
        target: { kind: 'scoped-unicast', peerId: 'peer', scope: { applicationId: 'app', workspaceId: 'workspace' }, admittedAudience }
    };
    const proof = { ...facts, digest: computeWsOutboxProvenanceDigest(entry, facts) };
    const repository = new FakeRuntimeStateRepository();
    const key = toWsOutboxProvenanceKey(entry.key);
    await repository.upsert({ namespace: WS_OUTBOX_PROVENANCE_NAMESPACE, key, value: JSON.stringify(proof), expireAtTimestamp: proof.expiresAtMs });
    const reader = new WsOutboxProvenanceReader({ repository, nowMs: () => Date.now(), readPrincipalSessionIds: async () => [] });
    return { message, entry, proof, repository, reader, key };
}

async function createPrincipalRoomFixture(mismatch: 'applicationId' | 'workspaceId' | null): Promise<WsOutboxProvenanceFixture> {
    const principalRef = { applicationId: 'app', workspaceId: 'workspace', principalId: 'alice' };
    const groupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room', ...(mismatch === null ? {} : { [mismatch]: 'other' }) };
    const message = newALPrincipalBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route: { topicId: 'room.relic.hunter', contextId: 'room', resourceId: 'private' },
            target: { principalRef, groupRef },
            typeId: 'relic.hunter.v1',
            resource: {},
            options: { ttlMs: 30_000 }
        }
    );
    const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
    const facts: Omit<WsOutboxProvenance, 'digest'> = {
        version: 1,
        producerKind: 'room-application',
        queueKey: entry.key,
        typeId: entry.typeId,
        messageId: message.id.msgId,
        senderId: message.id.senderId,
        expiresAtMs: entry.audit.expiryTs.epochMilliseconds,
        target: { kind: 'scoped-principal-broadcast', principalRef, admittedAudience: ['alice-session'] }
    };
    const proof = { ...facts, digest: computeWsOutboxProvenanceDigest(entry, facts) };
    const repository = new FakeRuntimeStateRepository();
    const key = toWsOutboxProvenanceKey(entry.key);
    await repository.upsert({ namespace: WS_OUTBOX_PROVENANCE_NAMESPACE, key, value: JSON.stringify(proof), expireAtTimestamp: proof.expiresAtMs });
    const reader = new WsOutboxProvenanceReader({ repository, nowMs: Date.now, readPrincipalSessionIds: async () => [] });
    return { message, entry, proof, repository, reader, key };
}
