import { expect, it } from 'vitest';

import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { NearbyAdmissionService } from '@shared-server/rallar-system/nearby/nearby-admission-service.ts';
import type { NearbyApplication } from '@shared-server/rallar-system/nearby/nearby-application.ts';
import { NearbyService } from '@shared-server/rallar-system/nearby/nearby-service.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createSqlServerAppInbox } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createRetentionDatabaseFixture, RETENTION_REF } from '../group-state/retention/group-retention-database-fixture.ts';
import { connectGuest, createNearbyRoom, disconnectNearbyHost, nearbyGuestSession } from './create-nearby-room.ts';

const network = 'a'.repeat(64);
const handle = 'b'.repeat(64);

it('keeps unknown destinations and forged application decisions out of AppInbox', async () => {
    const fixture = await createRetentionDatabaseFixture();
    const nowEpochMs = () => fixture.nowEpochMs;
    const queue = createSqlServerAppInbox({ database: fixture.storage.sql, nowEpochMs });
    try {
        const { dependencies, issuer } = await createNearbyRoom(fixture);
        const shared = { ...dependencies, nowEpochMs, runtime: fixture.runtime, appInbox: queue.inbox, timing: undefined };
        const admissions = new NearbyAdmissionService({ ...shared, serviceId: 'nearby', finishedRetentionMs: 3600000 });
        const rooms = new NearbyService({ ...shared, createHandle: () => handle });
        queue.inbox.start();
        const guest = await nearbyGuestSession(RETENTION_REF, 'b', fixture.nowEpochMs);
        const visitor = { roomRef: RETENTION_REF, principalId: guest.clientId, sessionId: guest.sessionId };
        const application = {
            ...visitor,
            requestId: crypto.randomUUID(),
            request: { action: 'request' as const, displayName: 'Visitor', handle, network, accessTokenDigest: await hashAuthSecret(guest.accessToken) }
        };
        const submit = async (input: NearbyApplication) => (await admissions.prepare(input, null, 'nearby'))?.enqueue();
        const drain = () => queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        const rows = async () => fixture.storage.sql`select ri_resource_id from resource_inbox where ri_type_id = 'APP_INBOX' order by ri_resource_id`;
        const publish = await rooms.prepare({ ...issuer, network, requestId: crypto.randomUUID(), request: { action: 'advertise', label: 'Room' } }, 'nearby');
        const published = await publish?.enqueue();
        await drain();
        expect((await published?.right?.wait())?.right).toMatchObject({ status: 'active' });
        const initial = await rows();
        await submit({ ...application, roomRef: { ...RETENTION_REF, groupId: 'unknown' } });
        await submit({ ...application, request: { ...application.request, network: 'e'.repeat(64) } });
        await submit({ ...application, request: { ...application.request, handle: 'f'.repeat(64) } });
        expect(await rows()).toEqual(initial);
        const requested = await submit(application);
        await drain();
        const pending = (await requested?.right?.wait())?.right;
        if (pending?.status !== 'pending') {
            throw new Error('Expected pending visitor');
        }
        const proof = pending.application;
        const before = await rows();
        await submit({ ...issuer, requestId: crypto.randomUUID(), request: { action: 'cancel', application: proof } });
        await submit({ ...visitor, requestId: crypto.randomUUID(), request: { action: 'approve', application: proof } });
        await submit({ ...issuer, requestId: crypto.randomUUID(), request: { action: 'decline', application: handle } });
        expect(await rows()).toEqual(before);
        const approval = { ...issuer, requestId: crypto.randomUUID(), request: { action: 'approve' as const, application: proof } };
        const accepted = await submit(approval);
        await drain();
        expect((await accepted?.right?.wait())?.right).toEqual({ status: 'approved' });
        const approved = await rows();
        const issuedAt = fixture.nowEpochMs;
        await disconnectNearbyHost(fixture);
        fixture.nowEpochMs++;
        await connectGuest(fixture, RETENTION_REF, { player: 'a', generation: 'a-reconnected', issuedAt });
        await submit({ ...application, requestId: crypto.randomUUID() });
        expect(await rows()).toEqual(approved);
        fixture.nowEpochMs += 130_000;
        const replay = await submit(approval);
        expect((await replay?.right?.wait())?.right).toEqual({ status: 'approved' });
        expect(await rows()).toEqual(approved);
    }
    finally {
        queue.inbox.stop();
        await fixture.storage.close();
    }
});
