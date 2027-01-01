import {
    requireExactKeys,
    requireExactOptionalKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../exact-object-decoding.ts';
import type { GroupScope } from '../group-types.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import type { RoomEvent } from '../room-events/room-event.ts';

export interface CourtDestinationPolicy {
    /**
     * How many players must claim a seat before anyone can open the court, and the fewest its result may hold.
     * Without it each claimed seat opens on its own, and the result needs every seat.
     */
    readonly minimumPlayers?: number;
    readonly destination: GroupScope;
    readonly activity: string;
    readonly capacity: number;
    readonly launchUrl: string;
    readonly returnUrl: string;
    readonly protocol: string;
    readonly authority: string;
    readonly namespace: string;
    readonly storeName: string;
}

function decodeEndpoint(value: unknown): string {
    requireString(value, 'Deployment endpoint');
    const url = new URL(value);
    if (
        url.username || url.password || url.search || url.hash || url.protocol !== 'https:' &&
            !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    ) {
        throw new TypeError('Untrusted court endpoint.');
    }
    return url.href;
}

export function decodeCourtDestinations(value: unknown): CourtDestinationPolicy[] {
    if (!Array.isArray(value) || !value.length) {
        throw new TypeError('Missing court destinations.');
    }
    const activities = new Set<string>();
    return value.map((raw) => {
        const row = requireRecord(raw, 'Court policy');
        requireExactOptionalKeys({
            value: row,
            required: [
                'destination',
                'activity',
                'capacity',
                'launchUrl',
                'returnUrl',
                'protocol',
                'authority',
                'namespace',
                'storeName'
            ],
            optional: ['minimumPlayers'],
            label: 'Court deployment'
        });
        const scope = requireRecord(row.destination, 'Court scope');
        requireExactKeys(scope, ['applicationId', 'workspaceId'], 'Court scope');
        const destination = {
            applicationId: assertValidRallarRouteId(scope.applicationId),
            workspaceId: assertValidRallarRouteId(scope.workspaceId)
        };
        requirePositiveInteger(row.capacity, 'Seat count');
        if (row.minimumPlayers !== undefined) {
            requirePositiveInteger(row.minimumPlayers, 'Minimum players');
            if (row.minimumPlayers > row.capacity) {
                throw new TypeError('A court cannot need more players than it has seats.');
            }
        }
        const activity = assertValidRallarRouteId(row.activity);
        if (activities.has(activity)) {
            throw new TypeError('Ambiguous court destination.');
        }
        activities.add(activity);
        requireString(row.protocol, 'Game protocol');
        return {
            ...(row.minimumPlayers !== undefined && { minimumPlayers: row.minimumPlayers }),
            destination,
            activity,
            capacity: row.capacity,
            launchUrl: decodeEndpoint(row.launchUrl),
            returnUrl: decodeEndpoint(row.returnUrl),
            protocol: row.protocol,
            authority: assertValidRallarRouteId(row.authority),
            namespace: assertValidRallarRouteId(row.namespace),
            storeName: assertValidRallarRouteId(row.storeName)
        };
    });
}

export function assertDestinationCapacity(
    policies: readonly CourtDestinationPolicy[] | undefined,
    activity: string | undefined,
    seats: number
) {
    const destination = policies?.find((item) => item.activity === activity);
    if (destination && destination.capacity !== seats) {
        throw new TypeError('Unsupported destination seat count.');
    }
}

/** How many more players must claim a seat before this court can open. */
export function computePlayersNeeded(
    { seats }: Pick<RoomEvent.Court, 'seats'>,
    { minimumPlayers = 0 }: Pick<CourtDestinationPolicy, 'minimumPlayers'>
): number {
    return Math.max(0, minimumPlayers - seats.filter((seat) => seat.deadline === null).length);
}

export function projectCourtReadiness(
    court: RoomEvent.Court,
    courtDestinations: readonly CourtDestinationPolicy[],
    closed: boolean
): Pick<RoomEvent.View['courts'][number], 'playersNeeded'> {
    const destination = courtDestinations.find((policy) =>
        policy.activity === court.activity && policy.capacity === court.capacity
    );
    return closed || destination?.minimumPlayers === undefined
        ? {}
        : { playersNeeded: computePlayersNeeded(court, destination) };
}
