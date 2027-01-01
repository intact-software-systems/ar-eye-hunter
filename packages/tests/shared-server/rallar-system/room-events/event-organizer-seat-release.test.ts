import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { computeGroupStateDeltaEnvelope } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-effects.ts';
import { RoomTurnAlertRepository } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-repository.ts';
import { ROOM_TURN_ALERTS_NAMESPACE, roomTurnAlertsStorageKey } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import { changeRoomEvent, createRoomEvent, type RoomEvent } from '@shared/api/room-events/room-event.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { expect, it } from 'vitest';
import {
    commitMutation,
    createRetentionDatabaseFixture,
    prepareMutation,
    requireMutationWrite,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from '../group-state/retention/group-retention-database-fixture.ts';
import { toDevice } from '../room-move-lists/turn-alerts/room-turn-alert-fixture.ts';
import { commitEventChange } from './commit-event-change.ts';

const COURT_REF = { ...RETENTION_REF, groupId: 'court-a' };

it('tells pages that the organizer\'s publication grant is gone, and forgets its turn alerts, when the organizer leaves its seat', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(fixture);
        const playing = await seatOrganizer(fixture);
        await grantOrganizerPublication(fixture);
        const turnAlerts = new RoomTurnAlertRepository(fixture.runtime);
        await fixture.runtime.upsert({
            namespace: ROOM_TURN_ALERTS_NAMESPACE,
            key: roomTurnAlertsStorageKey(COURT_REF, 'owner'),
            value: JSON.stringify({
                roomRef: COURT_REF,
                principalId: 'owner',
                devices: [{ principalId: 'owner', revision: 1, subscription: toDevice('owner') }]
            }),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
        expect(await turnAlerts.readRoom(COURT_REF)).toHaveLength(1);

        await writeEventCommand(fixture, playing, {
            action: 'release',
            groupId: COURT_REF.groupId,
            occurrence: playing.courts[0]!.occurrence,
            requeue: false
        });

        expect(await turnAlerts.readRoom(COURT_REF)).toEqual([]);
        const event = (await fixture.repository.listEvents(COURT_REF)).at(-1)!;
        expect(event).toMatchObject({ eventType: 'group-updated', payload: { principalId: 'owner' } });
        // The presence summary and the predecessor only label the delta; its grants come from the event and the snapshot.
        const delta = computeGroupStateDeltaEnvelope({
            event,
            coalescedEvents: [event],
            summary: {
                outcome: 'no-op',
                evaluatedAtEpochMs: fixture.nowEpochMs,
                summary: (await fixture.repository.findPresenceSummaryEntry(COURT_REF))!.value
            },
            predecessorCausalRevision: event.causalRevision,
            snapshot: (await fixture.repository.readSnapshot(COURT_REF))!
        });
        expect(delta).toMatchObject({ publicationGrants: [], removedPublicationGrantPrincipalIds: ['owner'] });
    }
    finally {
        await fixture.storage.close();
    }
});

async function seatOrganizer(fixture: RetentionDatabaseFixture): Promise<RoomEvent> {
    const command = {
        action: 'create',
        courts: [{ groupId: COURT_REF.groupId, capacity: 1 }],
        emptyReturnWindowMs: 12_345,
        closesAt: fixture.nowEpochMs + 30_000
    } as const;
    const created = createRoomEvent({ command, lobby: RETENTION_REF, organizerId: 'owner', nowEpochMs: fixture.nowEpochMs });
    await commitEventChange(fixture, { before: null, after: created, command });
    const proposed = await writeEventCommand(fixture, created, { action: 'propose', partyId: 'owner-party', players: ['owner'] });
    const court = proposed.courts[0]!;
    return await writeEventCommand(fixture, proposed, {
        action: 'claim',
        groupId: COURT_REF.groupId,
        occurrence: court.occurrence,
        offerRevision: court.seats[0]!.offerRevision,
        partyId: 'owner-party'
    });
}

async function grantOrganizerPublication(fixture: RetentionDatabaseFixture): Promise<void> {
    const granted = await prepareMutation(
        fixture,
        mutationDescriptor({
            operation: 'grantGroupPublication',
            scope: COURT_REF,
            groupId: COURT_REF.groupId,
            targetPrincipalId: 'owner',
            request: { requestId: 'grant-organizer', topicId: 'room.feed', publish: true, subscribe: true, actorPrincipalId: 'owner' }
        })
    );
    await commitMutation(fixture, requireMutationWrite(granted.computed));
}

async function writeEventCommand(
    fixture: RetentionDatabaseFixture,
    before: RoomEvent,
    command: RoomEvent.Command
): Promise<RoomEvent> {
    const after = changeRoomEvent({ event: before, command, principalId: 'owner', nowEpochMs: fixture.nowEpochMs });
    await commitEventChange(fixture, { before, after, command });
    return after;
}
