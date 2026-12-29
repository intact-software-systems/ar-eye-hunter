import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toEventCourtGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { readOrganizerRecovery } from '@shared-server/rallar-system/room-events/organizer-recovery/read-organizer-recovery.ts';
import { changeRoomEvent, createRoomEvent } from '@shared/api/room-events/room-event.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { expect, it } from 'vitest';
import {
    commitMutation,
    createRetentionDatabaseFixture,
    prepareMutation,
    requireMutationWrite,
    RETENTION_REF,
    seedRetentionRoom
} from '../group-state/retention/group-retention-database-fixture.ts';
import { commitEventChange } from './commit-event-change.ts';

it('issues an isolated player transport once and revokes the destination on rotation', async () => {
    const f = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(f);
        const lobby = RETENTION_REF;
        const nowEpochMs = f.nowEpochMs;
        const room = { applicationId: 'cards', workspaceId: 'cards-space', groupId: 'hand' };
        const create = {
            action: 'create',
            organizerRecovery: { graceMs: 100, tierWindowMs: 200 },
            courts: [{ groupId: 'court', capacity: 4, activity: 'hearts' }],
            closesAt: nowEpochMs + 90000
        } as const;
        const base = createRoomEvent({ lobby, organizerId: 'owner', command: create, nowEpochMs });
        await commitEventChange(f, { before: null, after: base, command: create });
        const principalId = 'owner';
        const propose = { action: 'propose', players: [principalId], partyId: 'one', activity: 'hearts' } as const;
        const offered = changeRoomEvent({ event: base, principalId, command: propose, nowEpochMs });
        await commitEventChange(f, { before: base, after: offered, command: propose });
        const claim = { action: 'claim', groupId: 'court', partyId: 'one', occurrence: 1, offerRevision: 2 } as const;
        const claimed = changeRoomEvent({ event: offered, principalId, command: claim, nowEpochMs });
        await commitEventChange(f, { before: offered, after: claimed, command: claim });
        const destination = { lobby, room, matchId: 'hand', courtId: 'court', occurrence: 1, activity: 'hearts', returnUrl: 'https://table.test/' };
        const clientId = 'guest-' + '1'.repeat(64);
        const grant = {
            principalId,
            partyId: 'one',
            offerRevision: 2,
            clientId,
            issuerSessionId: 'issuer',
            digest: 'b'.repeat(64),
            expiresAtEpochMs: nowEpochMs + 10000,
            sessionId: null
        };
        const launched = { ...claimed, revision: 4, destinations: [{ destination, grants: [grant] }] };
        const command = { action: 'settle' } as const;
        await commitEventChange(f, { before: claimed, after: launched, command });
        const snapshot = await f.repository.readSnapshot(room);
        expect(snapshot?.group.eventRoom?.destination).toEqual(destination);
        expect(snapshot?.group.ownerPrincipalId).not.toBe(principalId);
        const { sessionId, accessToken } = await toEventCourtGuestCredential(room, clientId, '3'.repeat(64));
        const active = { ...launched, revision: 5, destinations: [{ destination, grants: [{ ...grant, sessionId }] }] };
        await commitEventChange(f, {
            before: launched,
            after: active,
            command,
            actor: { principalId: clientId, sessionId },
            actorGuestLease: { admittedAtEpochMs: nowEpochMs, expiresAtEpochMs: nowEpochMs + ROOM_GUEST_LIFETIME_MS },
            guestTransport: { sessionId, accessTokenDigest: await hashAuthSecret(accessToken) }
        });
        const current = await f.repository.readSnapshot(room);
        if (!current) {
            throw new Error('Missing destination');
        }
        expect(current.members.find((m) => m.principalId === clientId)).toMatchObject({ role: 'member', guestLease: { courtSessionId: sessionId } });
        expect(await f.repository.readCourtDestinationAccess(current.group, sessionId, nowEpochMs, clientId)).toBeTruthy();
        expect(await f.repository.readCourtDestinationAccess(current.group, sessionId, nowEpochMs, 'wrong')).toBeNull();
        expect(await f.repository.readCourtDestinationAccess(current.group, 'other', nowEpochMs, clientId)).toBeNull();
        const owner = {
            clientId,
            sessionId,
            accessToken,
            guestRoom: room,
            username: clientId,
            issuedAtEpochMs: nowEpochMs,
            expiresAtEpochMs: nowEpochMs + ROOM_GUEST_LIFETIME_MS
        };
        const presence = await prepareMutation(
            { ...f, owner },
            mutationDescriptor({
                scope: room,
                groupId: room.groupId,
                operation: 'connectPresence',
                sessionId,
                request: {
                    principalId: clientId,
                    actorPrincipalId: clientId,
                    requestId: 'generation',
                    generationId: 'generation',
                    connectionGenerationId: 'generation',
                    publicationKey: null,
                    connectedAtEpochMs: nowEpochMs,
                    lastHeartbeatAtEpochMs: nowEpochMs,
                    expiresAtEpochMs: nowEpochMs + 10000
                }
            })
        );
        await commitMutation(f, requireMutationWrite(presence.computed));
        const recovery = await readOrganizerRecovery({
            event: active,
            policy: active.organizerRecovery!,
            permitted: new Set(['owner']),
            now: nowEpochMs + 200,
            groups: f.repository,
            authSessions: new AuthSessionPersistence(f.runtime)
        });
        expect(recovery.loss).toBeNull();
        const release = { action: 'release', abandon: true, groupId: 'court', occurrence: 1, requeue: false } as const;
        const rotated = changeRoomEvent({ event: active, command: release, principalId, nowEpochMs });
        await commitEventChange(f, { before: active, after: rotated, command: release });
        expect(await f.repository.readCourtDestinationAccess(current.group, sessionId, nowEpochMs, clientId)).toBeNull();
        expect((await f.repository.readSnapshot(room))?.group.status).toBe('archived');
    }
    finally {
        await f.storage.close();
    }
});
