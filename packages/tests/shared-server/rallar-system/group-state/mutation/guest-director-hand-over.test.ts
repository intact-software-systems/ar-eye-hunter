import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import {
    mutationDescriptor,
    type MutationDescriptorInput
} from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { toGroupGuestAdmissionCommand } from '@shared-server/rallar-system/group-state/mutation/membership/group-guest-admission.ts';
import { toTemporaryGroupCreationCommand } from '@shared-server/rallar-system/group-state/mutation/membership/temporary-group-creation.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import { expect, it } from 'vitest';

import {
    commitMutation,
    createRetentionDatabaseFixture,
    requireMutationWrite,
    RETENTION_REF,
    retryMutation
} from '../retention/group-retention-database-fixture.ts';

const scope = { scope: RETENTION_REF, groupId: RETENTION_REF.groupId };

type Fixture = Awaited<ReturnType<typeof createRetentionDatabaseFixture>>;
type Guest = Awaited<ReturnType<typeof createGuest>>;

it('lets a guest hand over the director’s seat while it holds it, and no other guest', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const [manager, host, player] = await Promise.all(['a', 'b', 'c'].map((secret) => createGuest(secret, fixture)));
        for (const guest of [manager, host, player]) {
            await admit(fixture, guest, guest === manager);
            await connect(fixture, guest);
        }
        await expect(appoint(fixture, player, { target: player, epoch: 0 })).rejects.toThrow(/unavailable/);
        await appoint(fixture, manager, { target: host, epoch: 0 });
        await expect(appoint(fixture, player, { target: player, epoch: 1 })).rejects.toThrow(/unavailable/);
        await appoint(fixture, host, { target: player, epoch: 1 });
        const snapshot = await fixture.repository.readSnapshot(RETENTION_REF);
        expect(readRallarGroupDirectorAppointment(snapshot?.group.metadata)).toMatchObject({
            principalId: player.clientId,
            sessionId: player.sessionId,
            epoch: 2
        });
        await expect(appoint(fixture, host, { target: host, epoch: 2 })).rejects.toThrow(/unavailable/);
    }
    finally {
        await fixture.storage.close();
    }
});

async function createGuest(secret: string, { nowEpochMs }: Fixture) {
    const credential = await toRoomGuestCredential(RETENTION_REF, secret.repeat(64));
    return {
        ...credential,
        username: credential.clientId,
        issuedAtEpochMs: nowEpochMs,
        expiresAtEpochMs: nowEpochMs + 14_400_000
    };
}

async function admit(fixture: Fixture, guest: Guest, isManager: boolean): Promise<void> {
    const common = {
        roomRef: RETENTION_REF,
        principalId: guest.clientId,
        requestId: guest.clientId,
        invitationVerifier: '1'.repeat(64),
        guestTransport: { sessionId: guest.sessionId, accessTokenDigest: await hashAuthSecret(guest.accessToken) }
    };
    const command = isManager
        ? toTemporaryGroupCreationCommand({ ...common, capacity: 3, lifetimeMs: 3_600_000, emptyReturnWindowMs: 30_000 })
        : toGroupGuestAdmissionCommand(common);
    const ingress = await fixture.mutations.captureGuestMembershipMutationIngress(command, fixture.nowEpochMs);
    await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
}

async function connect(fixture: Fixture, guest: Guest): Promise<void> {
    await change(fixture, guest, {
        ...scope,
        operation: 'connectPresence',
        sessionId: guest.sessionId,
        request: {
            actorPrincipalId: guest.clientId,
            principalId: guest.clientId,
            requestId: `connect-${guest.clientId}`,
            generationId: `generation-${guest.clientId}`,
            connectionGenerationId: `generation-${guest.clientId}`,
            publicationKey: null,
            connectedAtEpochMs: fixture.nowEpochMs,
            lastHeartbeatAtEpochMs: fixture.nowEpochMs,
            expiresAtEpochMs: fixture.nowEpochMs + 60_000
        }
    });
}

async function appoint(
    fixture: Fixture,
    actor: Guest,
    { target, epoch }: { readonly target: Guest; readonly epoch: number; }
): Promise<void> {
    await change(fixture, actor, {
        ...scope,
        operation: 'appointDirector',
        request: {
            requestId: `appoint-${epoch}-${actor.clientId}`,
            actorPrincipalId: actor.clientId,
            actorSessionId: actor.sessionId,
            succession: {
                operation: 'appoint',
                targetPrincipalId: target.clientId,
                targetSessionId: target.sessionId,
                expectedDirectorEpoch: epoch
            }
        }
    });
}

async function change(fixture: Fixture, actor: Guest, input: MutationDescriptorInput): Promise<void> {
    const ingress = await fixture.mutations.captureMutationIngress(mutationDescriptor(input), actor);
    await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, ingress)));
}
