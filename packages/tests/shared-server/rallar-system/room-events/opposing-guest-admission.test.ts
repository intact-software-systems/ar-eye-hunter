import { expect, it } from 'vitest';

import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { toGroupGuestAdmissionCommand } from '@shared-server/rallar-system/group-state/mutation/membership/group-guest-admission.ts';
import {
    computeGuestAdmissionChange,
    readGuestAdmissionChange
} from '@shared-server/rallar-system/group-state/mutation/membership/guest-admission-change.ts';
import { readNearbyRoom } from '@shared-server/rallar-system/nearby/read-nearby-room.ts';
import { EventRoomAccessEffects } from '@shared-server/rallar-system/room-events/group-access/event-room-access-effects.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { writeGuardedViewPublication } from '@shared-server/rallar-system/websocket/outbox/guarded-view-publication.ts';
import {
    changeRoomEvent,
    createRoomEvent,
    type RoomEvent
} from '@shared/api/room-events/room-event.ts';

import {
    createRetentionDatabaseFixture,
    RETENTION_REF,
    retryMutation
} from '../group-state/retention/group-retention-database-fixture.ts';
import { connectGuest, nearbyGuestSession } from '../nearby/create-nearby-room.ts';

it('accepts only a verified event claim and keeps the matched lobby private after moderation', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const roomRef = RETENTION_REF;
        const nowEpochMs = fixture.nowEpochMs;
        const host = await nearbyGuestSession(roomRef, 'a', nowEpochMs);
        const guest = await nearbyGuestSession(roomRef, 'b', nowEpochMs);
        const config = { serviceId: 'events', finishedRetentionMs: 60000 };
        const groups = fixture.repository;
        const sessions = new AuthSessionPersistence(fixture.runtime);
        const access = new EventRoomAccessEffects({ groups, sessions, ...config });
        const actor = { principalId: host.clientId, sessionId: host.sessionId };
        const command = { action: 'create', closesAt: nowEpochMs + 120000, emptyReturnWindowMs: 30000, courts: [{ groupId: 'east', capacity: 2 }] } as const;
        const event: RoomEvent = {
            ...createRoomEvent({ lobby: roomRef, organizerId: host.clientId, guestHosted: true, command, nowEpochMs }),
            opposingInvitationId: 'f'.repeat(64),
            matchedActivity: 'rotation',
            guestClaims: [{ claim: '1'.repeat(64), principalId: host.clientId, matchSide: 'a' }]
        };
        const input = { lobbyRef: roomRef, actor, nowEpochMs, traceId: 'matched' };
        const creation = {
            roomRef,
            requestId: 'create',
            principalId: host.clientId,
            capacity: 4,
            lifetimeMs: 120000,
            emptyReturnWindowMs: event.emptyReturnWindowMs,
            invitationVerifier: 'c'.repeat(64),
            guestTransport: { sessionId: host.sessionId, accessTokenDigest: await hashAuthSecret(host.accessToken) },
            courts: command.courts
        };
        const opened = await access.prepare({
            ...input,
            requestId: creation.requestId,
            guestCreation: creation,
            before: null,
            after: event,
            command
        });
        await fixture.storage.sql.begin((transaction) => access.write(transaction, opened));
        const lobby = await groups.findGroup(roomRef);
        expect(lobby?.eventRoom).toMatchObject({ opposing: true });
        expect(lobby?.guestInvitation).toBeUndefined();
        const events = new RoomEventRepository(fixture.runtime);
        const publication = events.prepare({
            before: null,
            after: event,
            fences: [],
            createdAtEpochMs: nowEpochMs,
            retentionMs: config.finishedRetentionMs,
            serviceId: config.serviceId,
            traceId: input.traceId,
            audience: [host.clientId]
        });
        await fixture.storage.sql.begin((transaction) => writeGuardedViewPublication(transaction, publication));
        await connectGuest(fixture, roomRef, { player: 'a', generation: 'a', issuedAt: nowEpochMs });
        const nearby = await readNearbyRoom({ groups, authSessions: sessions, events }, { ...actor, roomRef }, nowEpochMs);
        expect(nearby).toBeNull();

        const invitation = {
            ...config,
            roomRef,
            principalId: guest.clientId,
            displayName: 'Player',
            guestTransport: { sessionId: guest.sessionId, accessTokenDigest: await hashAuthSecret(guest.accessToken) },
            nowEpochMs,
            actor,
            expiresAtEpochMs: event.closesAt,
            traceId: 'claim',
            requestId: 'claim'
        };
        const read = await readGuestAdmissionChange(groups, { ...invitation, action: 'request' });
        expect(computeGuestAdmissionChange(read)).toBe('unavailable');
        const redemption = await fixture.mutations.captureGuestMembershipMutationIngress(
            toGroupGuestAdmissionCommand({ ...invitation, invitationVerifier: creation.invitationVerifier }),
            nowEpochMs
        );
        await expect(retryMutation(fixture, redemption)).rejects.toThrow(/event controls/);
        const claim = computeGuestAdmissionChange(await readGuestAdmissionChange(groups, { ...invitation, action: 'invite' }));
        if (typeof claim === 'string') {
            throw new Error('Expected a verified event claim to admit its guest');
        }
        await fixture.storage.sql.begin((transaction) => access.write(transaction, [claim]));
        const rotateVerifier = 'e'.repeat(64);
        const remove = { action: 'remove', targetId: guest.clientId, rotateVerifier } as const;
        const after = changeRoomEvent({ event, command: remove, nowEpochMs, principalId: host.clientId });
        const removal = await access.prepare({ ...input, requestId: 'remove', before: event, after, command: remove });
        await fixture.storage.sql.begin((transaction) => access.write(transaction, removal));
        const snapshot = await groups.readSnapshot(roomRef);
        expect(snapshot?.group.guestInvitation).toBeUndefined();
        expect(snapshot?.members.find((member) => member.principalId === guest.clientId)?.status).toBe('banned');
    }
    finally {
        await fixture.storage.close();
    }
});
