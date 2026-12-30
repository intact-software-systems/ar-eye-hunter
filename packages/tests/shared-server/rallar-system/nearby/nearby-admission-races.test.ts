import { expect, it, vi } from 'vitest';

import type { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import { writeAppOutboxInsert } from '@shared-server/rallar-system/app-outbox/app-outbox-insert.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { computeGuestAdmissionChange, readGuestAdmissionChange } from '@shared-server/rallar-system/group-state/mutation/membership/guest-admission-change.ts';
import { NearbyAdmissionService } from '@shared-server/rallar-system/nearby/nearby-admission-service.ts';
import type { NearbyApplication } from '@shared-server/rallar-system/nearby/nearby-application.ts';
import { NearbyService } from '@shared-server/rallar-system/nearby/nearby-service.ts';
import { NEARBY_LEASE_MS } from '@shared-server/rallar-system/nearby/nearby-storage.ts';
import type { NearbyRoomDependencies, NearbyRoomIssuer } from '@shared-server/rallar-system/nearby/read-nearby-room.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import type { NearbyAdmissionResult } from '@shared/api/nearby/nearby-admission.ts';
import type { NearbyRoomRequest, NearbyRoomResult } from '@shared/api/nearby/nearby-room.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createSqlServerAppInbox } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createRetentionDatabaseFixture, RETENTION_REF, type RetentionDatabaseFixture } from '../group-state/retention/group-retention-database-fixture.ts';
import { createNearbyRoom, nearbyGuestSession } from './create-nearby-room.ts';

const network = 'a'.repeat(64);
const handle = 'f'.repeat(64);
const traceId = 'admission-test';
const serviceId = 'nearby';
const finishedRetentionMs = 3600000;

interface AdmissionRace {
    readonly issuer: NearbyRoomIssuer;
    readonly dependencies: NearbyRoomDependencies;
    readonly admissions: NearbyAdmissionService;
    readonly timing: readonly RallarTimingEvent[];
    submit(input: NearbyApplication): Promise<RallarServerAppInbox.Admission<NearbyAdmissionResult>>;
    drain(): Promise<number>;
    advertise(request: NearbyRoomRequest, observedNetwork?: string): Promise<NearbyRoomResult | undefined>;
    stop(): void;
}

async function createAdmissionRace(fixture: RetentionDatabaseFixture): Promise<AdmissionRace> {
    const { issuer, dependencies } = await createNearbyRoom(fixture);
    const nowEpochMs = () => fixture.nowEpochMs;
    const timing: RallarTimingEvent[] = [];
    const queue = createSqlServerAppInbox({ database: fixture.storage.sql, nowEpochMs });
    const shared = { ...dependencies, nowEpochMs, runtime: fixture.runtime, appInbox: queue.inbox, timing: (event: RallarTimingEvent) => timing.push(event) };
    const admissions = new NearbyAdmissionService({ ...shared, serviceId, finishedRetentionMs });
    const rooms = new NearbyService({ ...shared, createHandle: () => handle });
    queue.inbox.start();
    const drain = () => queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
    async function submit(input: NearbyApplication) {
        const accepted = await (await admissions.prepare(input, null, traceId))?.enqueue();
        if (!accepted?.right) {
            throw new Error(accepted?.left?.code ?? 'Unexpected admission refusal');
        }
        return accepted.right;
    }
    async function advertise(request: NearbyRoomRequest, observedNetwork = network) {
        const prepared = await rooms.prepare({ ...issuer, network: observedNetwork, requestId: crypto.randomUUID(), request }, traceId);
        const admitted = await prepared?.enqueue();
        await drain();
        return (await admitted?.right?.wait())?.right;
    }
    const published = await advertise({ action: 'advertise', label: 'Lobby' });
    expect(published?.status).toBe('active');
    return { issuer, dependencies, admissions, submit, drain, advertise, timing, stop: () => queue.inbox.stop() };
}

interface SeatApplication {
    readonly visitor: NearbyRoomIssuer;
    readonly application: string;
    readonly approval: NearbyApplication;
    readonly accessTokenDigest: string;
    readonly input: NearbyApplication & { readonly request: Extract<NearbyApplication['request'], { action: 'request'; }>; };
}

async function applyForSeat(race: AdmissionRace, fixture: RetentionDatabaseFixture, player: string): Promise<SeatApplication> {
    const guest = await nearbyGuestSession(RETENTION_REF, player, fixture.nowEpochMs);
    const visitor = { roomRef: RETENTION_REF, principalId: guest.clientId, sessionId: guest.sessionId };
    const accessTokenDigest = await hashAuthSecret(guest.accessToken);
    const request = { action: 'request', displayName: 'Ash', handle, network, accessTokenDigest } as const;
    const input = { ...visitor, requestId: crypto.randomUUID(), request };
    const submitted = await race.submit(input);
    await race.drain();
    const result = (await submitted.wait()).right;
    if (result?.status !== 'pending') {
        throw new Error('Expected pending admission');
    }
    const application = result.application;
    const approval = { ...race.issuer, requestId: crypto.randomUUID(), request: { action: 'approve', application } as const };
    return { visitor, application, approval, accessTokenDigest, input };
}

const commitRaces = ['withdrawal', 'last seat', 'cancellation', 'expiry', 'host presence expiry'] as const;

it.each(commitRaces)('rechecks the pending seat after losing a commit race to %s', async (winner) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const race = await createAdmissionRace(fixture);
        const start = fixture.nowEpochMs;
        if (winner === 'host presence expiry') {
            fixture.nowEpochMs += 10_000;
            expect(await race.advertise({ action: 'renew', handle })).toMatchObject({ status: 'active', expiresAtEpochMs: start + 70_000 });
        }
        const first = await applyForSeat(race, fixture, 'b');
        const second = winner === 'last seat' ? await applyForSeat(race, fixture, 'c') : undefined;
        const stale = await race.submit(first.approval);
        const available = fixture.repository.isTemporaryGroupAvailable.bind(fixture.repository);
        // Commit the winner after the first admission has captured both authority and capacity.
        vi.spyOn(fixture.repository, 'isTemporaryGroupAvailable').mockImplementationOnce(async (...args) => {
            const before = await available(...args);
            if (winner === 'withdrawal') {
                await race.advertise({ action: 'stop', handle });
            }
            else if (winner === 'expiry' || winner === 'host presence expiry') {
                fixture.nowEpochMs = start + NEARBY_LEASE_MS;
            }
            else {
                const winning = await race.submit(
                    second?.approval ?? { ...first.visitor, requestId: crypto.randomUUID(), request: { action: 'cancel', application: first.application } }
                );
                await race.drain();
                await winning.wait();
            }
            return before;
        });
        await race.drain();
        await race.drain();
        expect((await stale.wait()).right).toEqual({ status: second ? 'full' : 'unavailable' });
        const attempts = race.timing.filter((event) => event.requestId === first.approval.requestId);
        expect(attempts.filter((event) => event.operation === 'write').map((event) => event.status)).toEqual(['error', 'ok']);
        for (const operation of ['read', 'compute', 'validate']) {
            expect(attempts.filter((event) => event.operation === operation && event.status === 'ok')).toHaveLength(2);
        }
        expect(await race.dependencies.authSessions.findSessionBySessionIdEntry(first.visitor.sessionId)).toBeUndefined();
        const status = await race.admissions.status(RETENTION_REF, first.visitor.principalId, first.application);
        expect(status).toBe(second ? 'pending' : winner === 'cancellation' ? 'cancelled' : 'unavailable');
        const active = (await fixture.repository.listMembers(RETENTION_REF)).filter((member) => member.status === 'active');
        expect(active.map((member) => member.principalId).sort()).toEqual(
            [race.issuer.principalId, ...(second ? [second.visitor.principalId] : [])].sort()
        );
        race.stop();
    }
    finally {
        await fixture.storage.close();
    }
});

it('rolls back the seat, proof, transport, receipt, event and notices when the final outbox row collides', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const race = await createAdmissionRace(fixture);
        const { visitor, application, approval, accessTokenDigest } = await applyForSeat(race, fixture, 'b');
        const { principalId, sessionId } = race.issuer;
        const read = await readGuestAdmissionChange(fixture.repository, {
            roomRef: RETENTION_REF,
            principalId: visitor.principalId,
            displayName: 'Ash',
            guestTransport: { sessionId: visitor.sessionId, accessTokenDigest },
            actor: { principalId, sessionId },
            action: 'approve',
            requestId: 'approve-' + application,
            expiresAtEpochMs: fixture.nowEpochMs + 120_000,
            nowEpochMs: fixture.nowEpochMs,
            traceId,
            serviceId,
            finishedRetentionMs
        });
        const grant = computeGuestAdmissionChange(read);
        if (typeof grant === 'string') {
            throw new Error('Expected grant');
        }
        const collision = grant.outboxWrites.at(-1);
        if (!collision) {
            throw new Error('Expected final outbox row');
        }
        await fixture.storage.sql.begin((transaction) => writeAppOutboxInsert(transaction, collision));
        const outbox = () =>
            fixture.storage.sql`select ri_resource_id from resource_inbox where ri_type_id in ('APP_OUTBOX','WS_OUTBOX') order by ri_resource_id`;
        const before = await fixture.repository.readPresenceSummaryEntries(RETENTION_REF);
        const notices = await outbox();
        const events = await fixture.repository.listEvents(RETENTION_REF);
        const accepted = await race.submit(approval);
        await race.drain();
        expect((await accepted.wait()).left?.code).toBe('resource-inbox-invariant-corruption');
        expect(await fixture.repository.readPresenceSummaryEntries(RETENTION_REF)).toEqual(before);
        expect(await fixture.repository.listEvents(RETENTION_REF)).toEqual(events);
        expect(await outbox()).toEqual(notices);
        expect(await fixture.repository.findIdempotentGroupMutationReceipt(RETENTION_REF, read.command.commandId)).toBeUndefined();
        expect(await race.dependencies.authSessions.findSessionBySessionIdEntry(visitor.sessionId)).toBeUndefined();
        expect(await race.admissions.applicants(race.issuer)).toEqual([{ application, displayName: 'Ash' }]);
        race.stop();
    }
    finally {
        await fixture.storage.close();
    }
});

it('refuses a queued approval past advertisement expiry and protects its request identity', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const race = await createAdmissionRace(fixture);
        const { visitor, application, approval } = await applyForSeat(race, fixture, 'b');
        const accepted = await race.submit(approval);
        const conflicting = await race.admissions.prepare({ ...approval, request: { action: 'decline', application } }, null, traceId);
        expect((await conflicting?.enqueue())?.left?.code).toBe('app-inbox-idempotency-conflict');
        fixture.nowEpochMs += 60_000;
        await race.drain();
        expect((await accepted.wait()).right).toEqual({ status: 'unavailable' });
        expect(await race.dependencies.authSessions.findSessionBySessionIdEntry(visitor.sessionId)).toBeUndefined();
        expect(await race.admissions.applicants(race.issuer)).toEqual([]);
        race.stop();
    }
    finally {
        await fixture.storage.close();
    }
});

it.each(
    [
        ['approve', 'approved', 'admitted'],
        ['decline', 'declined', 'declined'],
        ['cancel', 'cancelled', 'cancelled']
    ] as const
)('recovers the %s decision when it consumes the proof during a visitor status read', async (action, result, expected) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const race = await createAdmissionRace(fixture);
        const { visitor, application } = await applyForSeat(race, fixture, 'b');
        const actor = action === 'cancel' ? visitor : race.issuer;
        const queued = await race.submit({ ...actor, requestId: crypto.randomUUID(), request: { action, application } });
        const readMember = fixture.repository.findMember.bind(fixture.repository);
        vi.spyOn(fixture.repository, 'findMember').mockImplementationOnce(async (ref) => {
            const observed = await readMember(ref);
            await race.drain();
            return observed;
        });
        const status = await race.admissions.status(RETENTION_REF, visitor.principalId, application);
        expect((await queued.wait()).right).toEqual({ status: result });
        expect(await race.admissions.status(RETENTION_REF, visitor.principalId, application)).toBe(expected);
        expect(status).toBe(expected);
        race.stop();
    }
    finally {
        await fixture.storage.close();
    }
});

it.each(['session', 'digest', 'handle'])('fails closed when a pending proof carries a different guest transport %s', async (field) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const race = await createAdmissionRace(fixture);
        const { approval } = await applyForSeat(race, fixture, 'b');
        const other = await nearbyGuestSession(RETENTION_REF, 'c', fixture.nowEpochMs);
        const [binding] = await fixture.runtime.findAllEntries('nearby:application');
        const stored = JSON.parse(binding.value);
        if (field === 'session') {
            stored.sessionId = other.sessionId;
        }
        else if (field === 'digest') {
            stored.request.accessTokenDigest = await hashAuthSecret(other.accessToken);
        }
        else {
            stored.request.handle = 'c'.repeat(64);
        }
        const value = JSON.stringify(stored);
        await fixture.runtime.upsert({ namespace: 'nearby:application', key: binding.key, expireAtTimestamp: binding.expireAtTimestamp, value });
        await expect(race.admissions.prepare(approval, null, traceId)).rejects.toThrow(TypeError);
        expect(await race.dependencies.authSessions.findSessionBySessionIdEntry(other.sessionId)).toBeUndefined();
        race.stop();
    }
    finally {
        await fixture.storage.close();
    }
});

it.each(['cancel', 'approve'] as const)('allows %s on accepted requests through a network key rollover without accepting stale submissions', async (action) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const race = await createAdmissionRace(fixture);
        const { visitor, application, input } = await applyForSeat(race, fixture, 'b');
        const late = { ...input, requestId: crypto.randomUUID() };
        const prepared = await race.admissions.prepare(late, null, traceId);
        const nextNetwork = 'e'.repeat(64);
        fixture.nowEpochMs += 100;
        expect(await race.advertise({ action: 'renew', handle }, nextNetwork)).toMatchObject({ status: 'active', handle });
        const lateRequest = await prepared?.enqueue();
        await race.drain();
        expect((await lateRequest?.right?.wait())?.right).toEqual({ status: 'unavailable' });
        expect(await race.admissions.prepare({ ...late, requestId: crypto.randomUUID() }, null, traceId)).toBeNull();
        const replay = await race.submit({ ...input, request: { ...input.request, network: nextNetwork } });
        expect((await replay.wait()).right).toEqual({ status: 'pending', application });
        expect(await race.admissions.status(RETENTION_REF, visitor.principalId, application)).toBe('pending');
        expect(await race.admissions.applicants(race.issuer)).toEqual([{ application, displayName: 'Ash' }]);
        const actor = action === 'cancel' ? visitor : race.issuer;
        const decided = await race.submit({ ...actor, requestId: crypto.randomUUID(), request: { action, application } });
        await race.drain();
        expect((await decided.wait()).right).toEqual({ status: action === 'cancel' ? 'cancelled' : 'approved' });
        expect(await race.advertise({ action: 'renew', handle })).toMatchObject({ status: 'active', handle });
        expect(await race.admissions.applicants(race.issuer)).toEqual([]);
        expect(await race.admissions.status(RETENTION_REF, visitor.principalId, application)).toBe(action === 'cancel' ? 'cancelled' : 'admitted');
        race.stop();
    }
    finally {
        await fixture.storage.close();
    }
});

it('accepts a request under the new network key while the host lease still holds the previous one', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const race = await createAdmissionRace(fixture);
        const guest = await nearbyGuestSession(RETENTION_REF, 'b', fixture.nowEpochMs);
        const nextNetwork = 'e'.repeat(64);
        const input: NearbyApplication = {
            roomRef: RETENTION_REF,
            principalId: guest.clientId,
            sessionId: guest.sessionId,
            requestId: crypto.randomUUID(),
            request: { action: 'request', displayName: 'Ash', handle, network: nextNetwork, accessTokenDigest: await hashAuthSecret(guest.accessToken) }
        };
        expect(await race.admissions.prepare(input, 'd'.repeat(64), traceId)).toBeNull();
        const submitted = await (await race.admissions.prepare(input, network, traceId))?.enqueue();
        await race.drain();
        const result = (await submitted?.right?.wait())?.right;
        expect(result).toMatchObject({ status: 'pending' });
        expect(await race.advertise({ action: 'renew', handle }, nextNetwork)).toMatchObject({ status: 'active' });
        const replay = await (await race.admissions.prepare(input, nextNetwork, traceId))?.enqueue();
        expect((await replay?.right?.wait())?.right).toEqual(result);
        expect(await race.admissions.applicants(race.issuer)).toMatchObject([{ displayName: 'Ash' }]);
        race.stop();
    }
    finally {
        await fixture.storage.close();
    }
});
