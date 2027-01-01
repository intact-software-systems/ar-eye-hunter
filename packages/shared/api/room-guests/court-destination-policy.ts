import {
    requireExactKeys,
    requireExactOptionalKeys,
    requireOneOf,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../exact-object-decoding.ts';
import type { GroupScope } from '../group-types.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import { isCourtClaimed } from '../room-events/room-event-courts.ts';
import type { RoomEvent } from '../room-events/room-event.ts';

/** The game's server judged the match and saved its result in a store of the room. */
export interface RoomSaveResult {
    readonly from: 'room-save';
    readonly authority: string;
    readonly namespace: string;
    readonly storeName: string;
}

/** Every player of the court reported the same result to the room's move list. */
export interface PlayerAgreementResult {
    readonly from: 'player-agreement';
}

export interface CourtDestinationPolicy {
    readonly requireFullCourt?: true;
    readonly destination: GroupScope;
    readonly activity: string;
    readonly capacity: number;
    readonly launchUrl: string;
    readonly returnUrl: string;
    readonly protocol: string;
    /** Where the court's result comes from, and so who vouches for it. */
    readonly result: RoomSaveResult | PlayerAgreementResult;
}

function decodeResultSource(value: unknown): CourtDestinationPolicy['result'] {
    const source = requireRecord(value, 'Court result');
    const from = requireOneOf(source.from, ['room-save', 'player-agreement'], 'Court result source');
    if (from === 'player-agreement') {
        requireExactKeys(source, ['from'], 'Court result');
        return { from };
    }
    requireExactKeys(source, ['from', 'authority', 'namespace', 'storeName'], 'Court result');
    return {
        from,
        authority: assertValidRallarRouteId(source.authority),
        namespace: assertValidRallarRouteId(source.namespace),
        storeName: assertValidRallarRouteId(source.storeName)
    };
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
                'result'
            ],
            optional: ['requireFullCourt'],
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
        const activity = assertValidRallarRouteId(row.activity);
        if (activities.has(activity)) {
            throw new TypeError('Ambiguous court destination.');
        }
        activities.add(activity);
        requireString(row.protocol, 'Game protocol');
        return {
            ...(row.requireFullCourt === true && { requireFullCourt: true as const }),
            destination,
            activity,
            capacity: row.capacity,
            launchUrl: decodeEndpoint(row.launchUrl),
            returnUrl: decodeEndpoint(row.returnUrl),
            protocol: row.protocol,
            result: decodeResultSource(row.result)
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

export function projectCourtReadiness(
    court: RoomEvent.Court,
    courtDestinations: readonly CourtDestinationPolicy[],
    closed: boolean
): Pick<RoomEvent.View['courts'][number], 'allClaimed'> {
    const destination = courtDestinations.find((policy) =>
        policy.activity === court.activity && policy.capacity === court.capacity
    );
    return !closed && destination?.requireFullCourt === true && isCourtClaimed(court) ? { allClaimed: true } : {};
}
