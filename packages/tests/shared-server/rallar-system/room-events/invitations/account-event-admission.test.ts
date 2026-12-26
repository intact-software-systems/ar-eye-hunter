import { expect, it } from 'vitest';

import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { computeGroupMutation } from '@shared-server/rallar-system/group-state/mutation/orchestration/compute-group-mutation.ts';
import {
    computeAccountEventAdmission,
    readAccountEventAdmission
} from '@shared-server/rallar-system/room-events/invitations/account-event-admission.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { createTestAuthSession } from '../../group-state/group-state-test-runtime.ts';
import {
    commitMutation,
    createRetentionDatabaseFixture,
    RETENTION_REF,
    seedRetentionRoom
} from '../../group-state/retention/group-retention-database-fixture.ts';
import { openAccountEvent } from './open-account-event.ts';

it('refuses verified event consent outside the destination event lobby even inside group policy', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(fixture);
        const authSessions = new AuthSessionRepository(fixture.runtime);
        const session = createTestAuthSession('alice');
        await authSessions.putSession(session);
        const read = await readAccountEventAdmission({ mutations: fixture.mutations, authSessions }, {
            roomRef: RETENTION_REF,
            principalId: session.clientId,
            sessionId: session.sessionId,
            requestId: 'wrong-room',
            traceId: 'claim',
            nowEpochMs: fixture.nowEpochMs
        });
        if (!read) {
            throw new Error('Expected a signed-in player');
        }
        expect(() => computeGroupMutation({ ...read, verifiedEventInvitation: true })).toThrow(/event/i);
    }
    finally {
        await fixture.storage.close();
    }
});

it('only a verified claim admits one account to the lobby without granting court or guest access', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await openAccountEvent(fixture);
        const authSessions = new AuthSessionRepository(fixture.runtime);
        for (const principal of ['alice', 'bob']) {
            await authSessions.putSession(createTestAuthSession(principal));
        }
        const dependencies = { mutations: fixture.mutations, authSessions };
        const read = (principalId: string, groupId = RETENTION_REF.groupId) =>
            readAccountEventAdmission(dependencies, {
                roomRef: { ...RETENTION_REF, groupId },
                principalId,
                sessionId: principalId + '-session',
                requestId: 'claim-' + principalId,
                nowEpochMs: fixture.nowEpochMs,
                traceId: 'claim'
            });
        expect(computeAccountEventAdmission(await read('alice', 'court'))).toBe('unavailable');
        expect(computeAccountEventAdmission(await read('unknown'))).toBe('unavailable');
        const alice = await read('alice');
        if (!alice) {
            throw new Error('Expected authenticated membership read');
        }
        expect(() => computeGroupMutation(alice)).toThrow(/invite/i);
        const first = computeAccountEventAdmission(alice);
        const other = computeAccountEventAdmission(await read('bob'));
        if (typeof first === 'string' || typeof other === 'string') {
            throw new Error('Expected both to see the last place');
        }
        expect(first.members).toMatchObject([{ principalId: 'alice', role: 'member', status: 'active' }]);
        expect(first.members[0]?.guestLease).toBeUndefined();
        await commitMutation(fixture, first);
        await expect(commitMutation(fixture, other)).rejects.toThrow(RuntimeStateWriteConflictError);
        expect(computeAccountEventAdmission(await read('bob'))).toBe('full');
        expect((await fixture.repository.readSnapshot(RETENTION_REF))?.group.activeMemberCount).toBe(2);
    }
    finally {
        await fixture.storage.close();
    }
});
