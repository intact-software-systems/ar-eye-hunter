import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { computeGroupStateDeltaEnvelope } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-effects.ts';
import { RoomTurnAlertRepository } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-repository.ts';
import { toParticipationKey } from '@shared/api/group-presence/to-participation-key.ts';
import { changeRoomEvent, createRoomEvent, type RoomEvent } from '@shared/api/room-events/room-event.ts';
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
import { storeTurnAlertConsent } from '../room-move-lists/turn-alerts/room-turn-alert-fixture.ts';
import { commitEventChange } from './commit-event-change.ts';

const COURT_REF = { ...RETENTION_REF, groupId: 'court-a' };

it('tells pages that the organizer\'s publication grant is gone, and forgets its turn alerts, when the organizer leaves its seat', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(fixture);
        const playing = await seatOrganizer(fixture);
        await grantOrganizerPublication(fixture);
        const turnAlerts = new RoomTurnAlertRepository(fixture.runtime);
        await storeTurnAlertConsent(fixture.runtime, COURT_REF, 'owner');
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

it('forgets every player\'s turn alerts in the rooms that close with the event', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(fixture);
        const playing = await seatOrganizer(fixture);
        const turnAlerts = new RoomTurnAlertRepository(fixture.runtime);
        for (const roomRef of [RETENTION_REF, COURT_REF]) {
            await storeTurnAlertConsent(fixture.runtime, roomRef, 'owner');
            await storeTurnAlertConsent(fixture.runtime, roomRef, 'earlier-player');
        }

        await writeEventCommand(fixture, playing, { action: 'close' });

        for (const roomRef of [RETENTION_REF, COURT_REF]) {
            expect((await fixture.repository.findGroup(roomRef))?.status).toBe('archived');
            expect(await turnAlerts.readRoom(roomRef)).toEqual([]);
        }
    }
    finally {
        await fixture.storage.close();
    }
});

it('ends the organizer\'s stay on the court when the organizer leaves its seat', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(fixture);
        const playing = await seatOrganizer(fixture);
        const readOrganizer = async () => (await fixture.repository.findMember({ ...COURT_REF, principalId: 'owner' }))!;
        const seated = await readOrganizer();

        await writeEventCommand(fixture, playing, {
            action: 'release',
            groupId: COURT_REF.groupId,
            occurrence: playing.courts[0]!.occurrence,
            requeue: false
        });

        const released = await readOrganizer();
        expect(released).toMatchObject({ status: 'active', role: 'owner' });
        expect(toParticipationKey(released)).not.toBe(toParticipationKey(seated));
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
