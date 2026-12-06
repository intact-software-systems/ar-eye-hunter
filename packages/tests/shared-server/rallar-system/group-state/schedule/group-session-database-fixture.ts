import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import type { GroupMutationDescriptor } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { createTestAuthSession } from '../group-state-test-runtime.ts';
import {
    commitMutation,
    createRetentionDatabaseFixture,
    prepareMutation,
    requireMutationWrite,
    retryMutation,
    type RetentionDatabaseFixture
} from '../retention/group-retention-database-fixture.ts';

export const ref = { applicationId: 'scheduled-tests', workspaceId: 'default', groupId: 'last-seat' };

export async function createScheduledFixture(
    startOffsetMs = 3_600_000,
    managed = false,
    guestBooking = false,
    options: { joinMode?: 'open' | 'invite-only'; seatAlerts?: boolean; liveStandby?: boolean; } = {}
) {
    const fixture = await createRetentionDatabaseFixture({ capacity: { defaultMaxMembers: null, scheduledSeatAlertsEnabled: options.seatAlerts === true } });
    const create = await prepareMutation(
        fixture,
        mutationDescriptor({
            operation: 'createGroup',
            scope: ref,
            groupId: ref.groupId,
            request: {
                requestId: 'create-session',
                groupId: ref.groupId,
                displayName: 'Last seat',
                kind: 'room',
                joinMode: options.joinMode ?? 'open',
                maxMembers: 2,
                ...(managed ? { roomLobby: { returnWindowMs: 5000, claimWindowMs: 10000 } } : {}),
                createdByPrincipalId: 'owner',
                actorPrincipalId: 'owner',
                retention: { mode: 'temporary' },
                scheduledStartAtEpochMs: fixture.nowEpochMs + startOffsetMs,
                ...(guestBooking && { guestBooking: true }),
                ...(options.liveStandby && {liveStandby:true})
            }
        })
    );
    await commitMutation(fixture, requireMutationWrite(create.computed));
    return fixture;
}

export async function prepareForAccount(fixture: RetentionDatabaseFixture, principalId: string, descriptor: GroupMutationDescriptor) {
    const session = createTestAuthSession(principalId);
    await new AuthSessionRepository(fixture.runtime).putSession(session);
    const ingress = await fixture.mutations.captureMutationIngress(descriptor, session);
    return { ingress, computed: await retryMutation(fixture, ingress) };
}
