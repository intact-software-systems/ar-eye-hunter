import { expect, it } from 'vitest';

import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { readNearbyRoom } from '@shared-server/rallar-system/nearby/read-nearby-room.ts';

import {
    commitMutation,
    createRetentionDatabaseFixture,
    requireMutationWrite,
    RETENTION_REF,
    retryMutation,
    type RetentionDatabaseFixture
} from '../group-state/retention/group-retention-database-fixture.ts';
import {
    createNearbyRoom,
    joinNearbyRoom,
    nearbyGuestSession
} from './create-nearby-room.ts';

it.each(['room', 'event'] as const)('requires an issued live host in the exact advertised %s', async (kind) => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture, RETENTION_REF, kind);
        const now = fixture.nowEpochMs;
        const first = await readNearbyRoom(dependencies, issuer, now);
        expect(first?.available).toBe(true);
        const guest = await joinNearbyRoom(fixture, RETENTION_REF);
        expect(await readNearbyRoom(dependencies, issuer, now)).toMatchObject({
            available: false,
            hostGeneration: first?.hostGeneration
        });
        expect(await readNearbyRoom(dependencies, guest, now)).toBeNull();
        expect(await readNearbyRoom(dependencies, { ...issuer, sessionId: guest.sessionId }, now)).toBeNull();
        const other = { ...RETENTION_REF, workspaceId: 'other' };
        expect(await readNearbyRoom(dependencies, { ...issuer, roomRef: other }, now)).toBeNull();
        expect(await readNearbyRoom(dependencies, issuer, now + 60_000)).toBeNull();
        const sessions = new AuthSessionPersistence(fixture.runtime);
        const login = await sessions.findSessionBySessionIdEntry(issuer.sessionId);
        await sessions.deleteSessionBySessionIdIfRevision(issuer.sessionId, login!.entry.revision);
        expect(await readNearbyRoom(dependencies, issuer, now)).toBeNull();
    }
    finally {
        await fixture.storage.close();
    }
});

it('withdraws visibility when a still-live host session loses its admission generation', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture);
        const admission = await fixture.repository.findPresenceAdmissionEntry({
            ...RETENTION_REF,
            principalId: issuer.principalId
        });
        if (!admission) {
            throw new Error('Expected a present room manager');
        }
        await fixture.repository.updatePresenceAdmission({
            ...admission.value,
            admittedSessions: []
        }, admission.entry.revision);
        expect(await readNearbyRoom(dependencies, issuer, fixture.nowEpochMs)).toBeNull();
    }
    finally {
        await fixture.storage.close();
    }
});

it('distinguishes a returned manager from their earlier term even at the same clock instant', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const { issuer, dependencies } = await createNearbyRoom(fixture);
        const guest = await joinNearbyRoom(fixture, RETENTION_REF);
        const first = await readNearbyRoom(dependencies, issuer, fixture.nowEpochMs);
        expect(first).not.toBeNull();
        await transfer(fixture, 'a', guest.principalId);
        expect(await readNearbyRoom(dependencies, issuer, fixture.nowEpochMs)).toBeNull();
        expect(await readNearbyRoom(dependencies, guest, fixture.nowEpochMs)).not.toBeNull();
        await transfer(fixture, 'b', issuer.principalId);
        const current = await readNearbyRoom(dependencies, issuer, fixture.nowEpochMs);
        expect(current).not.toBeNull();
        expect(current?.hostGeneration).not.toEqual(first?.hostGeneration);
    }
    finally {
        await fixture.storage.close();
    }
});

async function transfer(fixture: RetentionDatabaseFixture, player: string, targetPrincipalId: string) {
    const guest = await nearbyGuestSession(RETENTION_REF, player, fixture.nowEpochMs);
    const ingress = await fixture.mutations.captureMutationIngress(
        mutationDescriptor({
            scope: RETENTION_REF,
            groupId: RETENTION_REF.groupId,
            operation: 'transferGroupOwnership',
            targetPrincipalId,
            request: {
                actorPrincipalId: guest.clientId,
                requestId: 'transfer-' + player,
                newOwnerPrincipalId: targetPrincipalId
            }
        }),
        guest
    );
    await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
}
