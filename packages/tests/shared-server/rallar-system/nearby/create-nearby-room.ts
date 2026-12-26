import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { toGroupGuestAdmissionCommand } from '@shared-server/rallar-system/group-state/mutation/membership/group-guest-admission.ts';
import { toTemporaryGroupCreationCommand } from '@shared-server/rallar-system/group-state/mutation/membership/temporary-group-creation.ts';
import type { NearbyRoomDependencies, NearbyRoomIssuer } from '@shared-server/rallar-system/nearby/read-nearby-room.ts';
import { EventRoomAccessEffects } from '@shared-server/rallar-system/room-events/group-access/event-room-access-effects.ts';
import type { GuestEventCreation } from '@shared-server/rallar-system/room-events/guest-event-creation.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { TemporaryEventService } from '@shared-server/rallar-system/room-events/temporary-event-service.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createSqlServerAppInbox } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import {
    commitMutation,
    requireMutationWrite,
    RETENTION_REF,
    retryMutation,
    type RetentionDatabaseFixture
} from '../group-state/retention/group-retention-database-fixture.ts';

interface GuestConnection {
    readonly player: string;
    readonly generation: string;
    readonly issuedAt: number;
}

interface NearbyRoomFixture {
    readonly issuer: NearbyRoomIssuer;
    readonly dependencies: NearbyRoomDependencies;
}

export async function createNearbyRoom(
    fixture: RetentionDatabaseFixture,
    roomRef: GroupRef = RETENTION_REF,
    kind: 'room' | 'event' = 'room'
): Promise<NearbyRoomFixture> {
    const dependencies = {
        groups: fixture.repository,
        authSessions: new AuthSessionPersistence(fixture.runtime),
        events: new RoomEventRepository(fixture.runtime)
    };
    const guest = await guestRequest(roomRef, 'a');
    const creation = { ...guest, lifetimeMs: 120_000, emptyReturnWindowMs: 30_000, capacity: 2 };
    if (kind === 'room') {
        const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(
            toTemporaryGroupCreationCommand(creation),
            fixture.nowEpochMs
        );
        await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
    }
    else {
        await openEvent(fixture, dependencies, { ...creation, courts: [{ groupId: 'east', capacity: 2 }] });
    }
    const issuer = { roomRef, principalId: guest.principalId, sessionId: guest.guestTransport.sessionId };
    await connectGuest(fixture, roomRef, { player: 'a', generation: 'a', issuedAt: fixture.nowEpochMs });
    return { issuer, dependencies };
}

export async function joinNearbyRoom(fixture: RetentionDatabaseFixture, roomRef: GroupRef): Promise<NearbyRoomIssuer> {
    const guest = await guestRequest(roomRef, 'b');
    const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(
        toGroupGuestAdmissionCommand(guest),
        fixture.nowEpochMs
    );
    await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
    await connectGuest(fixture, roomRef, { player: 'b', generation: 'b', issuedAt: fixture.nowEpochMs });
    return { roomRef, principalId: guest.principalId, sessionId: guest.guestTransport.sessionId };
}

export async function nearbyGuestSession(roomRef: GroupRef, player: string, now: number) {
    const guest = await toRoomGuestCredential(roomRef, player.repeat(64));
    return { ...guest, username: guest.clientId, issuedAtEpochMs: now, expiresAtEpochMs: now + ROOM_GUEST_LIFETIME_MS };
}

async function guestRequest(roomRef: GroupRef, player: string) {
    const guest = await toRoomGuestCredential(roomRef, player.repeat(64));
    return {
        roomRef,
        requestId: guest.clientId,
        principalId: guest.clientId,
        invitationVerifier: '1'.repeat(64),
        guestTransport: { sessionId: guest.sessionId, accessTokenDigest: await hashAuthSecret(guest.accessToken) }
    };
}

export async function disconnectNearbyHost(fixture: RetentionDatabaseFixture, room: GroupRef = RETENTION_REF) {
    const guest = await nearbyGuestSession(room, 'a', fixture.nowEpochMs);
    const ingress = await fixture.mutations.captureMutationIngress(
        mutationDescriptor({
            scope: room,
            groupId: room.groupId,
            operation: 'disconnectPresence',
            sessionId: guest.sessionId,
            request: {
                actorPrincipalId: guest.clientId,
                principalId: guest.clientId,
                requestId: 'disconnect-a',
                generationId: 'a',
                disconnectedAtEpochMs: fixture.nowEpochMs
            }
        }),
        guest
    );
    await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
}

export async function connectGuest(fixture: RetentionDatabaseFixture, roomRef: GroupRef, connection: GuestConnection) {
    const now = fixture.nowEpochMs;
    const { player, generation, issuedAt } = connection;
    const guest = await nearbyGuestSession(roomRef, player, issuedAt);
    const ingress = await fixture.mutations.captureMutationIngress(
        mutationDescriptor({
            scope: roomRef,
            groupId: roomRef.groupId,
            operation: 'connectPresence',
            sessionId: guest.sessionId,
            request: {
                actorPrincipalId: guest.clientId,
                principalId: guest.clientId,
                requestId: 'connect-' + generation,
                generationId: generation,
                connectionGenerationId: generation,
                publicationKey: null,
                connectedAtEpochMs: now,
                lastHeartbeatAtEpochMs: now,
                expiresAtEpochMs: now + 60_000
            }
        }),
        guest
    );
    await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
}

async function openEvent(fixture: RetentionDatabaseFixture, dependencies: NearbyRoomDependencies, command: GuestEventCreation) {
    const nowEpochMs = () => fixture.nowEpochMs;
    const queue = createSqlServerAppInbox({ database: fixture.storage.sql, nowEpochMs });
    const config = { serviceId: 'events', finishedRetentionMs: 3_600_000, organizerIds: [], handoverWindowMs: 1000 };
    const roomAccess = new EventRoomAccessEffects({
        groups: fixture.repository,
        sessions: new AuthSessionPersistence(fixture.runtime),
        ...config
    });
    const service = new TemporaryEventService({
        ...dependencies,
        appInbox: queue.inbox,
        runtime: fixture.runtime,
        roomAccess,
        nowEpochMs
    }, config);
    queue.inbox.start();
    try {
        const pending = await service.createGuest.enqueue({ command, traceId: 'create' });
        await queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        if (!(await pending.right?.wait())?.right) {
            throw new Error('Guest event failed to open');
        }
    }
    finally {
        queue.inbox.stop();
    }
}
