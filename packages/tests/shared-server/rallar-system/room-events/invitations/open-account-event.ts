import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { createRoomEvent } from '@shared/api/room-events/room-event.ts';
import { commitEventChange } from '../commit-event-change.ts';

import {
    commitMutation,
    prepareMutation,
    requireMutationWrite,
    RETENTION_REF,
    type RetentionDatabaseFixture
} from '../../group-state/retention/group-retention-database-fixture.ts';

export async function openAccountEvent(fixture: RetentionDatabaseFixture, lobby: GroupRef = RETENTION_REF) {
    const { nowEpochMs, owner } = fixture;
    const created = await prepareMutation(
        fixture,
        mutationDescriptor({
            operation: 'createGroup',
            scope: lobby,
            groupId: lobby.groupId,
            request: {
                groupId: lobby.groupId,
                requestId: 'open',
                displayName: 'Private event',
                kind: 'room',
                joinMode: 'invite-only',
                createdByPrincipalId: owner.clientId,
                maxMembers: 2,
                lifecyclePolicy: { manager: { selection: 'assigned', assignedPrincipalIds: [owner.clientId] }, admission: { mode: 'manager-approval' } }
            }
        })
    );
    await commitMutation(fixture, requireMutationWrite(created.computed));
    const command = {
        action: 'create',
        courts: [{ groupId: 'court', capacity: 2 }],
        closesAt: nowEpochMs + 60_000,
        emptyReturnWindowMs: 30_000
    } as const;
    const event = createRoomEvent({ lobby, organizerId: owner.clientId, nowEpochMs, command });
    await commitEventChange(fixture, { before: null, after: event, command });
}
