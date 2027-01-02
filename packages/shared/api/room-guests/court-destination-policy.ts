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

/** Every player of the match reported the same result to the room's move list. */
export interface PlayerAgreementResult {
    readonly from: 'player-agreement';
}

export interface CourtDestinationPolicy {
    /** The fewest players a match may have. Without it the court needs every seat. */
    readonly minimumPlayers?: number;
    readonly destination: GroupScope;
    readonly activity: string;
    readonly capacity: number;
    readonly launchUrl: string;
    readonly returnUrl: string;
    readonly protocol: string;
    readonly result: PlayerAgreementResult;
}

function decodeResultSource(value: unknown): PlayerAgreementResult {
    const source = requireRecord(value, 'Court result');
    requireExactKeys(source, ['from'], 'Court result');
    return { from: requireOneOf(source.from, ['player-agreement'], 'Court result source') };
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
