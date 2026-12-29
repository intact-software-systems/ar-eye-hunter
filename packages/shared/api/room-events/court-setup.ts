import type { PlainJsonValue } from '../../repository/compare-plain-json.ts';
import { requirePositiveInteger } from '../exact-object-decoding.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import type { RoomEvent } from './room-event.ts';

export function assertCourtCapacity(capacity: unknown): asserts capacity is number {
    requirePositiveInteger(capacity, 'Court capacity');
    if (capacity === Number.MAX_SAFE_INTEGER) {
        throw new TypeError('Court capacity must leave space for its administrative membership.');
    }
}

export function createEventCourts(
    lobbyId: string,
    settings: readonly RoomEvent.CourtSetup[]
): Pick<RoomEvent, 'courts' | 'activities'> {
    const ids = new Set([lobbyId]);
    const courts = settings.map(({ groupId, capacity, activity }) => {
        assertValidRallarRouteId(groupId);
        assertCourtCapacity(capacity);
        if (ids.has(groupId)) {
            throw new TypeError('An event needs distinct lobby and court identities.');
        }
        ids.add(groupId);
        return {
            groupId,
            capacity,
            occurrence: 1,
            seats: [],
            ...(activity !== undefined && { activity: assertValidRallarRouteId(activity) })
        };
    });
    const activities = [...new Set(courts.flatMap((court) => court.activity ? [court.activity] : []))];
    if (activities.length && courts.some((court) => !court.activity)) {
        throw new TypeError('Choose an activity for each court.');
    }
    return { courts, ...(activities.length && { activities }) };
}

export function assertStoredCourtActivities(event: RoomEvent): void {
    if (
        event.activities && (!event.activities.length || event.matchedActivity || event.opposingInvitationId) ||
        [...event.courts, ...event.queue, ...event.proposals].some(({ activity }) =>
            event.activities ? !activity || !event.activities.includes(activity) : activity !== undefined
        )
    ) {
        throw new TypeError('Inconsistent court activities.');
    }
}

export function decodeCourtActivity(activity: PlainJsonValue | undefined) {
    return activity === undefined ? {} : { activity: assertValidRallarRouteId(activity) };
}

export function nextCourtActivity(event: RoomEvent, player: string, activity: string | undefined) {
    if (activity !== undefined && (event.organizerId !== player || !event.activities?.includes(activity))) {
        throw new TypeError('Only the organizer may select an agreed activity on rotation.');
    }
    return activity === undefined ? {} : { activity };
}
