import {
    requireExactKeys,
    requireExactOptionalKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../exact-object-decoding.ts';
import type { GroupScope } from '../group-types.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import { isCourtClaimed } from '../room-events/room-event-courts.ts';
import type { RoomEvent } from '../room-events/room-event.ts';

export interface CourtDestinationPolicy {
    readonly requireFullCourt?: true;
    readonly destination: GroupScope;
    readonly activity: string;
    /** Without a lower bound the deployment accepts exactly its configured capacity. */
    readonly minimumCapacity?: number;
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
        const destination = decodeCourtDestinationPolicy(raw);
        if (activities.has(destination.activity)) {
            throw new TypeError('Ambiguous court destination.');
        }
        activities.add(destination.activity);
        return destination;
    });
}

function decodeCourtDestinationPolicy(raw: unknown): CourtDestinationPolicy {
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
        optional: ['requireFullCourt', 'minimumCapacity'],
        label: 'Court deployment'
    });
    if (row.requireFullCourt !== undefined && row.requireFullCourt !== true) {
        throw new TypeError('Invalid court readiness policy.');
    }
    const scope = requireRecord(row.destination, 'Court scope');
    requireExactKeys(scope, ['applicationId', 'workspaceId'], 'Court scope');
    const destination = {
        applicationId: assertValidRallarRouteId(scope.applicationId),
        workspaceId: assertValidRallarRouteId(scope.workspaceId)
    };
    requirePositiveInteger(row.capacity, 'Seat count');
    const { minimumCapacity } = row;
    if (minimumCapacity !== undefined) {
        requirePositiveInteger(minimumCapacity, 'Minimum seat count');
        if (minimumCapacity > row.capacity) {
            throw new TypeError('Minimum seat count exceeds the court capacity.');
        }
    }
    requireString(row.protocol, 'Game protocol');
    return {
        ...(row.requireFullCourt === true && { requireFullCourt: true as const }),
        destination,
        activity: assertValidRallarRouteId(row.activity),
        ...(minimumCapacity !== undefined && { minimumCapacity }),
        capacity: row.capacity,
        launchUrl: decodeEndpoint(row.launchUrl),
        returnUrl: decodeEndpoint(row.returnUrl),
        protocol: row.protocol,
        authority: assertValidRallarRouteId(row.authority),
        namespace: assertValidRallarRouteId(row.namespace),
        storeName: assertValidRallarRouteId(row.storeName)
    };
}

export function assertDestinationCapacity(
    policies: readonly CourtDestinationPolicy[] | undefined,
    activity: string | undefined,
    seats: number
) {
    const destination = policies?.find((item) => item.activity === activity);
    if (destination && !supportsCourtCapacity(destination, seats)) {
        throw new TypeError('Unsupported destination seat count.');
    }
}

function supportsCourtCapacity(policy: CourtDestinationPolicy, seats: number): boolean {
    return Number.isSafeInteger(seats) && seats >= (policy.minimumCapacity ?? policy.capacity) &&
        seats <= policy.capacity;
}

/** Launch and settlement use the exact court size, never the number of grants that happen to exist. */
export function resolveCourtDestination(
    policies: readonly CourtDestinationPolicy[],
    court: Pick<RoomEvent.Court, 'activity' | 'capacity'>
): CourtDestinationPolicy | undefined {
    const policy = policies.find((candidate) => candidate.activity === court.activity);
    if (!policy || !supportsCourtCapacity(policy, court.capacity)) {
        return;
    }
    const { minimumCapacity, ...deployment } = policy;
    return { ...deployment, capacity: court.capacity };
}

export function projectCourtReadiness(
    court: RoomEvent.Court,
    courtDestinations: readonly CourtDestinationPolicy[],
    closed: boolean
): Pick<RoomEvent.View['courts'][number], 'allClaimed'> {
    const destination = resolveCourtDestination(courtDestinations, court);
    return !closed && destination?.requireFullCourt === true && isCourtClaimed(court) ? { allClaimed: true } : {};
}
