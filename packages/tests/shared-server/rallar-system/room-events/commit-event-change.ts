import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { EventRoomAccessEffects } from '@shared-server/rallar-system/room-events/group-access/event-room-access-effects.ts';
import type { RoomEventActor } from '@shared-server/rallar-system/room-events/room-event-command.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { writeGuardedViewPublication } from '@shared-server/rallar-system/websocket/outbox/guarded-view-publication.ts';

import type { RetentionDatabaseFixture } from '../group-state/retention/group-retention-database-fixture.ts';

interface EventChange extends Pick<EventRoomAccessEffects.Input, 'before' | 'after' | 'command' | 'actorGuestLease' | 'guestTransport'> {
    readonly actor?: RoomEventActor;
    readonly audience?: readonly string[];
}

export async function commitEventChange(fixture: RetentionDatabaseFixture, change: EventChange): Promise<void> {
    const { actor = { principalId: fixture.owner.clientId, sessionId: fixture.owner.sessionId }, audience = [actor.principalId], ...transition } = change;
    const { after } = transition;
    const effects = new EventRoomAccessEffects({
        groups: fixture.repository,
        sessions: new AuthSessionPersistence(fixture.runtime),
        serviceId: 'events',
        finishedRetentionMs: 3_600_000
    });
    const writes = await effects.prepare({
        ...transition,
        lobbyRef: after.lobby,
        actor,
        requestId: 'test-' + after.revision,
        nowEpochMs: fixture.nowEpochMs,
        traceId: 'trace'
    });
    const events = new RoomEventRepository(fixture.runtime);
    const publication = events.prepare({
        before: await events.read(after.lobby),
        after,
        fences: [],
        createdAtEpochMs: fixture.nowEpochMs,
        retentionMs: 3_600_000,
        traceId: 'trace',
        serviceId: 'events',
        audience
    });
    await fixture.storage.sql.begin(async (transaction) => {
        await writeGuardedViewPublication(transaction, publication);
        await effects.write(transaction, writes);
    });
}
