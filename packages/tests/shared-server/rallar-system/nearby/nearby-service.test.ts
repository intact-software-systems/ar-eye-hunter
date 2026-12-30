import { randomBytes } from 'node:crypto';
import {
    expect,
    it,
    vi
} from 'vitest';

import type { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { NearbyService } from '@shared-server/rallar-system/nearby/nearby-service.ts';
import type { NearbyRoomDependencies, NearbyRoomIssuer } from '@shared-server/rallar-system/nearby/read-nearby-room.ts';
import type { NearbyRoomRequest, NearbyRoomResult } from '@shared/api/nearby/nearby-room.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createSqlServerAppInbox } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import {
    createRetentionDatabaseFixture,
    RETENTION_REF,
    type RetentionDatabaseFixture
} from '../group-state/retention/group-retention-database-fixture.ts';
import {
    connectGuest,
    createNearbyRoom,
    disconnectNearbyHost,
    joinNearbyRoom
} from './create-nearby-room.ts';

const network = 'a'.repeat(64);
const otherNetwork = 'b'.repeat(64);
const handle = 'c'.repeat(64);
const on = (key: string) => ({ current: key, previous: key });
const advertise = { action: 'advertise', label: 'Friends' } as const;

interface Replica {
    readonly service: NearbyService;
    readonly reader: InboxQueueReader;
    submit(requestId: string, request: NearbyRoomRequest, source?: string): Promise<NearbyRoomResult>;
    enqueue(
        requestId: string,
        request: NearbyRoomRequest,
        source?: string
    ): Promise<Either<AppInboxFailure, RallarServerAppInbox.Admission<NearbyRoomResult>> | undefined>;
    setHandle(value: string): void;
}

function createReplica(fixture: RetentionDatabaseFixture, dependencies: NearbyRoomDependencies, issuer: NearbyRoomIssuer): Replica {
    const nowEpochMs = () => fixture.nowEpochMs;
    const queue = createSqlServerAppInbox({ database: fixture.storage.sql, nowEpochMs });
    let nextHandle = handle;
    const service = new NearbyService({
        ...dependencies,
        appInbox: queue.inbox,
        runtime: fixture.runtime,
        nowEpochMs,
        createHandle: () => issuer.roomRef.groupId === RETENTION_REF.groupId ? nextHandle : randomBytes(32).toString('hex'),
        timing: undefined
    });
    queue.inbox.start();
    async function enqueue(requestId: string, request: NearbyRoomRequest, source = network) {
        const prepared = await service.prepare({ ...issuer, network: source, requestId, request }, 'nearby-test');
        return await prepared?.enqueue();
    }
    async function submit(requestId: string, request: NearbyRoomRequest, source = network) {
        const admission = await enqueue(requestId, request, source);
        if (!admission) {
            return { status: 'unavailable' } as const;
        }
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
    return {
        service,
        submit,
        enqueue,
        reader: queue.reader,
        setHandle: (value: string) => {
            nextHandle = value;
        }
    };
}

async function expectPublicationRejectedOnRedelivery(host: Replica, admitted: RallarServerAppInbox.Admission<NearbyRoomResult>) {
    const resilience = createAppInboxTestResilience(0);
    await host.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, resilience);
    expect(await host.service.list(RETENTION_REF, on(network))).toEqual([]);
    await host.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, resilience);
    expect((await admitted.wait()).right).toEqual({ status: 'unavailable' });
    expect(await host.service.list(RETENTION_REF, on(network))).toEqual([]);
}

it.each(['advertise', 'renew'] as const)('does not revive a withdrawal when %s redelivers at the same instant', async (action) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture);
        const host = createReplica(fixture, dependencies, issuer);
        const competing = createReplica(fixture, dependencies, issuer);
        const activeHandle = action === 'renew' ? handle : 'd'.repeat(64);
        if (action === 'renew') {
            await host.submit('publish', advertise);
        }
        const request = action === 'renew' ? { action, handle } : advertise;
        const admitted = await host.enqueue('race', request);
        if (!admitted?.right) {
            throw new Error('Expected successful queue admission');
        }
        const sessions = dependencies.authSessions;
        const findSession = sessions.findSessionBySessionIdEntry.bind(sessions);
        vi.spyOn(sessions, 'findSessionBySessionIdEntry').mockImplementationOnce(async (sessionId) => {
            const earlier = await findSession(sessionId);
            if (action === 'advertise') {
                competing.setHandle(activeHandle);
                expect(await competing.submit('second', { ...advertise, label: 'New' })).toMatchObject({ handle: activeHandle });
            }
            expect(await competing.submit('withdraw', { action: 'stop', handle: activeHandle })).toEqual({ status: 'stopped' });
            return earlier;
        });
        await expectPublicationRejectedOnRedelivery(host, admitted.right);
        expect(await host.submit('new-choice', advertise)).toMatchObject({ status: 'active' });
    }
    finally {
        await fixture.storage.close();
    }
});

it.each(['previous lease', 'host presence', 'new lease'] as const)('does not publish when the %s expires between read and commit', async (deadline) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture);
        const host = createReplica(fixture, dependencies, issuer);
        const start = fixture.nowEpochMs;
        if (deadline === 'previous lease') {
            expect(await host.submit('publish', advertise)).toMatchObject({ status: 'active', handle });
        }
        fixture.nowEpochMs += 10_000;
        if (deadline !== 'host presence') {
            const [hostSession] = (await fixture.repository.readPresenceSummaryEntries(RETENTION_REF)).presenceSessions;
            await fixture.repository.putPresenceSession({
                ...hostSession.value,
                lastHeartbeatAtEpochMs: fixture.nowEpochMs,
                expiresAtEpochMs: start + 90_000
            });
        }
        const admitted = await host.enqueue('delayed', deadline === 'previous lease' ? { action: 'renew', handle } : advertise);
        if (!admitted?.right) {
            throw new Error('Expected successful queue admission');
        }
        const sessions = dependencies.authSessions;
        const findSession = sessions.findSessionBySessionIdEntry.bind(sessions);
        vi.spyOn(sessions, 'findSessionBySessionIdEntry').mockImplementationOnce(async (sessionId) => {
            const earlier = await findSession(sessionId);
            fixture.nowEpochMs = start + (deadline === 'new lease' ? 70_000 : 60_000);
            return earlier;
        });
        await expectPublicationRejectedOnRedelivery(host, admitted.right);
    }
    finally {
        await fixture.storage.close();
    }
});

it('requires fresh consent after the host reconnects with the same guest credential', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture);
        const host = createReplica(fixture, dependencies, issuer);
        await host.submit('publish', advertise);
        const admitted = await host.enqueue('queued', advertise);
        if (!admitted?.right) {
            throw new Error('Expected successful queue admission');
        }
        const issuedAt = fixture.nowEpochMs;
        await disconnectNearbyHost(fixture);
        expect(await host.submit('stop', { action: 'stop', handle })).toEqual({ status: 'unavailable' });
        fixture.nowEpochMs++;
        await connectGuest(fixture, RETENTION_REF, { player: 'a', generation: 'a-returned', issuedAt });
        await host.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        expect((await admitted.right.wait()).right).toEqual({ status: 'unavailable' });
        expect(await host.service.list(RETENTION_REF, on(network))).toEqual([]);
        expect(await host.submit('stale', { action: 'renew', handle })).toEqual({ status: 'unavailable' });
        expect(await host.submit('reopen', advertise)).toMatchObject({ status: 'active' });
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
        await expect(service.list(RETENTION_REF, on(network))).rejects.toThrow('Nearby lease scope');
        const [index] = await fixture.runtime.findAllEntries('nearby:networks');
        const key = index.key.replace(network, otherNetwork);
        await fixture.runtime.upsert({ namespace: 'nearby:networks', key, value: index.value, expireAtTimestamp: index.expireAtTimestamp });
        await expect(service.list(RETENTION_REF, on(otherNetwork))).rejects.toThrow('Nearby network scope');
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
        expect(await visitor.service.list(RETENTION_REF, on(network))).toEqual([{ handle, label: 'Friends', available: true, expiresAtEpochMs }]);
        expect(await visitor.service.list(RETENTION_REF, on(otherNetwork))).toEqual([]);
        expect(await visitor.service.list({ ...RETENTION_REF, workspaceId: 'other' }, on(network))).toEqual([]);
        const other = await joinNearbyRoom(fixture, RETENTION_REF);
        expect(await createReplica(fixture, dependencies, other).submit('not-host', advertise)).toEqual({ status: 'unavailable' });
        expect(await visitor.service.list(RETENTION_REF, on(network))).toEqual([{ handle, label: 'Friends', available: false, expiresAtEpochMs }]);
        const reconnected = createReplica(fixture, dependencies, issuer);
        expect(await reconnected.submit('stop', { action: 'stop', handle })).toEqual({ status: 'stopped' });
        expect(await host.submit('publish', advertise)).toEqual(result);
        expect(await host.submit('late', { action: 'renew', handle })).toEqual({ status: 'unavailable' });
        expect(await visitor.service.list(RETENTION_REF, on(network))).toEqual([]);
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
        const original = await submit('publish', advertise);
        fixture.nowEpochMs += 1_000;
        const retry = createReplica(fixture, dependencies, issuer);
        expect(await retry.submit('publish', advertise, otherNetwork)).toEqual(original);
        expect(await service.list(RETENTION_REF, on(network))).toHaveLength(1);
        expect(await service.list(RETENTION_REF, on(otherNetwork))).toEqual([]);
        await expect(submit('publish', { ...advertise, label: 'changed' })).rejects.toThrow('app-inbox-idempotency-conflict');
        expect(await submit('renew', { action: 'renew', handle }, otherNetwork)).toEqual({
            status: 'active',
            handle,
            expiresAtEpochMs: fixture.nowEpochMs + 60_000
        });
        expect(await service.list(RETENTION_REF, on(network))).toEqual([]);
        expect(await service.list(RETENTION_REF, on(otherNetwork))).toHaveLength(1);
        fixture.nowEpochMs += 60_000;
        expect(await service.list(RETENTION_REF, on(otherNetwork))).toEqual([]);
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
        const listing = await hosts[0].service.list(RETENTION_REF, on(network));
        expect(listing.map((item) => item.handle).sort()).toEqual(handles.toSorted());
        await hosts[0].submit('stop', { action: 'stop', handle: handles[0] });
        expect((await hosts[20].submit('try-again', advertise)).status).toBe('active');
        expect(await hosts[0].service.list(RETENTION_REF, on(network))).toHaveLength(20);
    }
    finally {
        await fixture.storage.close();
    }
});

it('keeps a room listed once and selectable while the network key rotates', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture);
        const { service, submit } = createReplica(fixture, dependencies, issuer);
        await submit('publish', advertise);
        const rotated = { current: otherNetwork, previous: network };
        const selected = { roomRef: RETENTION_REF, kind: 'room' };
        expect(await service.list(RETENTION_REF, rotated)).toMatchObject([{ handle }]);
        expect(await service.resolve(RETENTION_REF, rotated, handle)).toEqual(selected);
        fixture.nowEpochMs += 20_000;
        await submit('renew', { action: 'renew', handle }, otherNetwork);
        expect(await service.list(RETENTION_REF, rotated)).toMatchObject([{ handle }]);
        expect(await service.resolve(RETENTION_REF, rotated, handle)).toEqual(selected);
    }
    finally {
        await fixture.storage.close();
    }
});

it('returns no more than one full list when both network keys hold rooms', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        let service: NearbyService | undefined;
        for (let index = 0; index < 21; index++) {
            const { issuer, dependencies } = await createNearbyRoom(fixture, { ...RETENTION_REF, groupId: 'room-' + index });
            const replica = createReplica(fixture, dependencies, issuer);
            service = replica.service;
            const result = await replica.submit('start-' + index, advertise, index < 20 ? network : otherNetwork);
            expect(result.status).toBe('active');
        }
        expect(await service?.list(RETENTION_REF, { current: otherNetwork, previous: network })).toHaveLength(20);
    }
    finally {
        await fixture.storage.close();
    }
});
