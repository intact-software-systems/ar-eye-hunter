import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import {
    commitMutation,
    prepareMutation,
    requireMutationWrite,
    type RetentionDatabaseFixture
} from './group-retention-database-fixture.ts';

/** Connects the fixture's owner to the room for one minute. */
export async function connectRetentionPlayer(f: RetentionDatabaseFixture, room: GroupRef) {
    const { nowEpochMs, owner: { clientId, sessionId } } = f;
    const presence = await prepareMutation(
        f,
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
                expiresAtEpochMs: nowEpochMs + 60_000
            }
        })
    );
    await commitMutation(f, requireMutationWrite(presence.computed));
}
