import { randomBytes } from 'node:crypto';
import { expect, it, vi } from 'vitest';

import { NearbyService } from '@shared-server/rallar-system/nearby/nearby-service.ts';
import type { NearbyRoomDependencies, NearbyRoomIssuer } from '@shared-server/rallar-system/nearby/read-nearby-room.ts';
import type { NearbyRoomRequest } from '@shared/api/nearby/nearby-room.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createSqlServerAppInbox } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import {
    createRetentionDatabaseFixture,
    RETENTION_REF,
    type RetentionDatabaseFixture
} from '../group-state/retention/group-retention-database-fixture.ts';
import { createNearbyRoom, joinNearbyRoom } from './create-nearby-room.ts';

const network = 'a'.repeat(64);
const otherNetwork = 'b'.repeat(64);
const handle = 'c'.repeat(64);
const advertise = { action: 'advertise', label: 'Friends' } as const;

function createReplica(fixture: RetentionDatabaseFixture, dependencies: NearbyRoomDependencies, issuer: NearbyRoomIssuer) {
    const nowEpochMs = () => fixture.nowEpochMs;
    const queue = createSqlServerAppInbox({ database: fixture.storage.sql, nowEpochMs });
    const service = new NearbyService({
        ...dependencies,
        appInbox: queue.inbox,
        runtime: fixture.runtime,
        nowEpochMs,
        createHandle: () => issuer.roomRef.groupId === RETENTION_REF.groupId ? handle : randomBytes(32).toString('hex'),
        timing: undefined
    });
    queue.inbox.start();
    async function submit(requestId: string, request: NearbyRoomRequest, source = network) {
        const admission = await service.mutate.enqueue({
            command: { ...issuer, network: source, requestId, request, captured: null },
            traceId: 'nearby-test'
        });
        if (!admission.right) {
            throw new Error(admission.left?.code);
        }
        await queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        const result = await admission.right.wait();
        if (!result.right) {
            throw new Error(result.left?.code);
        }
        return result.right;
    }
    return { service, submit, reader: queue.reader };
}

it('rolls back a renewal overtaken by withdrawal and rechecks the generation on redelivery', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture);
        const host = createReplica(fixture, dependencies, issuer);
        const competing = createReplica(fixture, dependencies, issuer);
        await host.submit('publish', advertise);
        const sessions = dependencies.authSessions;
        const findSession = sessions.findSessionBySessionIdEntry.bind(sessions);
        vi.spyOn(sessions, 'findSessionBySessionIdEntry').mockImplementationOnce(async (sessionId) => {
            const earlier = await findSession(sessionId);
            expect(await competing.submit('stop', { action: 'stop', handle })).toEqual({ status: 'stopped' });
            return earlier;
        });
        const admitted = await host.service.mutate.enqueue({
            command: { ...issuer, network, requestId: 'race', request: { action: 'renew', handle }, captured: null },
            traceId: 'nearby-race'
        });
        const resilience = createAppInboxTestResilience(0);
        await host.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, resilience);
        expect(await host.service.list(RETENTION_REF, network)).toEqual([]);
        await host.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, resilience);
        expect((await admitted.right!.wait()).right).toEqual({ status: 'unavailable' });
        expect(await host.service.list(RETENTION_REF, network)).toEqual([]);
    }
    finally {
        await fixture.storage.close();
    }
});

it('rejects network rows or advertised leases stored under the wrong scope', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture);
        const { service, submit } = createReplica(fixture, dependencies, issuer);
        await submit('publish', advertise);
        const [lease] = await fixture.runtime.findAllEntries('nearby:leases');
        const wrongRoom = { ...RETENTION_REF, applicationId: 'another-app' };
        const value = JSON.stringify({ ...JSON.parse(lease.value), roomRef: wrongRoom });
        await fixture.runtime.upsert({ namespace: 'nearby:leases', key: lease.key, value, expireAtTimestamp: lease.expireAtTimestamp });
        await expect(service.list(RETENTION_REF, network)).rejects.toThrow('Nearby lease scope');
        const [index] = await fixture.runtime.findAllEntries('nearby:networks');
        const key = index.key.replace(network, otherNetwork);
        await fixture.runtime.upsert({ namespace: 'nearby:networks', key, value: index.value, expireAtTimestamp: index.expireAtTimestamp });
        await expect(service.list(RETENTION_REF, otherNetwork)).rejects.toThrow('Nearby network scope');
    }
    finally {
        await fixture.storage.close();
    }
});

it.each(['room', 'event'] as const)('advertises a private %s only to its scoped network and withdraws on another replica', async (kind) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture, RETENTION_REF, kind);
        const host = createReplica(fixture, dependencies, issuer);
        const visitor = createReplica(fixture, dependencies, issuer);
        const expiresAtEpochMs = fixture.nowEpochMs + 60_000;
        const result = await host.submit('publish', advertise);
        expect(result).toEqual({ status: 'active', handle, expiresAtEpochMs });
        expect(await visitor.service.list(RETENTION_REF, network)).toEqual([{ handle, label: 'Friends', available: true, expiresAtEpochMs }]);
        expect(await visitor.service.list(RETENTION_REF, otherNetwork)).toEqual([]);
        expect(await visitor.service.list({ ...RETENTION_REF, workspaceId: 'other' }, network)).toEqual([]);
        const other = await joinNearbyRoom(fixture, RETENTION_REF);
        expect(await createReplica(fixture, dependencies, other).submit('not-host', advertise)).toEqual({ status: 'unavailable' });
        expect(await visitor.service.list(RETENTION_REF, network)).toEqual([{ handle, label: 'Friends', available: false, expiresAtEpochMs }]);
        const reconnected = createReplica(fixture, dependencies, issuer);
        expect(await reconnected.submit('stop', { action: 'stop', handle })).toEqual({ status: 'stopped' });
        expect(await host.submit('publish', advertise)).toEqual(result);
        expect(await host.submit('late', { action: 'renew', handle })).toEqual({ status: 'unavailable' });
        expect(await visitor.service.list(RETENTION_REF, network)).toEqual([]);
    }
    finally {
        await fixture.storage.close();
    }
});

it('moves a renewed advertisement to only the freshly observed network, preserving membership', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture);
        const { service, submit } = createReplica(fixture, dependencies, issuer);
        await submit('publish', advertise);
        fixture.nowEpochMs += 1_000;
        await expect(submit('publish', { ...advertise, label: 'changed' })).rejects.toThrow('app-inbox-idempotency-conflict');
        expect(await submit('renew', { action: 'renew', handle }, otherNetwork)).toEqual({
            status: 'active',
            handle,
            expiresAtEpochMs: fixture.nowEpochMs + 60_000
        });
        expect(await service.list(RETENTION_REF, network)).toEqual([]);
        expect(await service.list(RETENTION_REF, otherNetwork)).toHaveLength(1);
        fixture.nowEpochMs += 60_000;
        expect(await service.list(RETENTION_REF, otherNetwork)).toEqual([]);
        expect(await submit('late', { action: 'renew', handle }, otherNetwork)).toEqual({ status: 'unavailable' });
        const room = await fixture.repository.readPresenceSummaryEntries(RETENTION_REF);
        expect(room.members.map((member) => member.value.principalId)).toEqual([issuer.principalId]);
    }
    finally {
        await fixture.storage.close();
    }
});

it('bounds one network at twenty simultaneous listings and releases withdrawn slots', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const hosts = [];
        const handles = [];
        for (let index = 0; index < 21; index++) {
            const roomRef = { ...RETENTION_REF, groupId: 'room-' + index };
            const { issuer, dependencies } = await createNearbyRoom(fixture, roomRef);
            const replica = createReplica(fixture, dependencies, issuer);
            hosts.push(replica);
            const result = await replica.submit('start-' + index, advertise);
            expect(result.status).toBe(index < 20 ? 'active' : 'limit');
            if (result.status === 'active') {
                handles.push(result.handle);
            }
        }
        const listing = await hosts[0].service.list(RETENTION_REF, network);
        expect(listing.map((item) => item.handle).sort()).toEqual(handles.toSorted());
        await hosts[0].submit('stop', { action: 'stop', handle: handles[0] });
        expect((await hosts[20].submit('try-again', advertise)).status).toBe('active');
        expect(await hosts[0].service.list(RETENTION_REF, network)).toHaveLength(20);
    }
    finally {
        await fixture.storage.close();
    }
});
