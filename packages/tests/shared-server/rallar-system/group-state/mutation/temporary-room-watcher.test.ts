import { expect, it } from 'vitest';

import { roomGuestTransportSessionId } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { toGroupGuestAdmissionCommand } from '@shared-server/rallar-system/group-state/mutation/membership/group-guest-admission.ts';
import { toTemporaryGroupCreationCommand } from '@shared-server/rallar-system/group-state/mutation/membership/temporary-group-creation.ts';
import { readGroupVisibility } from '@shared-server/rallar-system/group-state/policy/group-snapshot-visibility-policy.ts';
import { countGroupPlayers } from '@shared/api/group-spectating.ts';

import {
    commitMutation,
    createRetentionDatabaseFixture,
    requireMutationWrite,
    RETENTION_REF,
    retryMutation
} from '../retention/group-retention-database-fixture.ts';

it('admits one spectator separately from a full temporary player room and refuses a second', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        const creator = toTemporaryGroupCreationCommand({
            ...await guest('a'),
            capacity: 1,
            spectatorCapacity: 1,
            lifetimeMs: 300000,
            emptyReturnWindowMs: 30000
        });
        const creation = await fixture.mutations.captureGuestMembershipMutationIngress(creator, fixture.nowEpochMs);
        await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, creation)));
        const watcher = toGroupGuestAdmissionCommand({ ...await guest('b'), participation: 'spectator' });
        const admission = await fixture.mutations.captureGuestMembershipMutationIngress(watcher, fixture.nowEpochMs);
        await commitMutation(fixture, requireMutationWrite(await retryMutation(fixture, admission)));
        const snapshot = await fixture.repository.readSnapshot(RETENTION_REF);
        expect(snapshot?.members.map((row) => row.role).sort()).toEqual(['owner', 'spectator']);
        expect(countGroupPlayers(snapshot!)).toBe(1);
        expect(readGroupVisibility({ snapshot: snapshot!, actor: { principalId: 'outside' } })).toBe('none');
        const another = toGroupGuestAdmissionCommand({ ...await guest('c'), participation: 'spectator' });
        const declined = await fixture.mutations.captureGuestMembershipMutationIngress(another, fixture.nowEpochMs);
        await expect(retryMutation(fixture, declined)).rejects.toThrow(/spectator capacity/i);
    }
    finally {
        await fixture.storage.close();
    }
});

async function guest(name: string) {
    const principalId = 'guest-' + name.repeat(64);
    return {
        roomRef: RETENTION_REF,
        invitationVerifier: 'd'.repeat(64),
        principalId,
        requestId: name,
        guestTransport: { sessionId: await roomGuestTransportSessionId(principalId), accessTokenDigest: 'A'.repeat(43) }
    };
}
