import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { writeGuardedViewPublication } from '@shared-server/rallar-system/websocket/outbox/guarded-view-publication.ts';
import type { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { Group } from '@shared/api/group-types.ts';
import { createRoomEvent } from '@shared/api/room-events/room-event.ts';

import type { ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';

interface CourtEventStorage {
    readonly storage: ResourceInboxTestStorage;
    readonly runtime: PSqlRuntimeStateRepository;
}

/** Stores the running event that this court room belongs to; without it the room counts as closed. */
export async function storeCourtEvent({ storage, runtime }: CourtEventStorage, court: Group): Promise<void> {
    const destination = court.eventRoom!.destination!;
    const nowEpochMs = Date.now();
    const event = createRoomEvent({
        lobby: destination.lobby,
        organizerId: 'organizer',
        guestHosted: true,
        nowEpochMs,
        command: {
            action: 'create',
            closesAt: nowEpochMs + 3_600_000,
            courts: [{ groupId: destination.courtId, capacity: court.maxMembers!, activity: destination.activity }]
        }
    });
    const publication = new RoomEventRepository(runtime).prepare({
        before: null,
        after: { ...event, destinations: [{ destination, grants: [] }] },
        fences: [],
        createdAtEpochMs: nowEpochMs,
        retentionMs: 3_600_000,
        traceId: 'trace',
        serviceId: 'events',
        audience: []
    });
    await storage.sql.begin((transaction) => writeGuardedViewPublication(transaction, publication));
}
