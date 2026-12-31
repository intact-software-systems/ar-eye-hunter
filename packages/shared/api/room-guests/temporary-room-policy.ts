import { requireExactOptionalKeys, requirePositiveInteger, requireRecord } from '../exact-object-decoding.ts';
import { assertGroupRetentionIntent } from '../group-retention.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import { decodeCourtDestinations, type CourtDestinationPolicy } from './court-destination-policy.ts';
import { ROOM_GUEST_LIFETIME_MS } from './invitation.ts';

export interface TemporaryRoomPolicy {
    readonly spectatorCapacity?: 1;
    readonly defaultCapacity: number;
    readonly maximumCapacity: number;
    readonly lifetimeMs: number;
    readonly emptyReturnWindowMs: number;
    /** The most rooms any one application may have created within a creation window. */
    readonly creationLimit: number;
    /** The most rooms any one client address may have created within a creation window. */
    readonly creationLimitPerAddress: number;
    readonly creationWindowMs: number;
    readonly workspaceId?: string;
}

export interface GuestEventPolicy extends TemporaryRoomPolicy {
    readonly maximumCourts: number;
    readonly courtDestinations?: readonly CourtDestinationPolicy[];
    readonly courtActivities?: readonly string[];
}

const DEFAULT_TEMPORARY_ROOM_POLICY: TemporaryRoomPolicy = {
    defaultCapacity: 4,
    maximumCapacity: 4,
    lifetimeMs: ROOM_GUEST_LIFETIME_MS,
    emptyReturnWindowMs: 900_000,
    creationLimit: 60,
    creationLimitPerAddress: 20,
    creationWindowMs: 60_000
};

export function decodeTemporaryRoomPolicy(value: unknown): TemporaryRoomPolicy {
    const { workspaceId, ...overrides } = requireRecord(value, 'Temporary room policy');
    requireExactOptionalKeys({
        value: overrides,
        required: [],
        optional: [...Object.keys(DEFAULT_TEMPORARY_ROOM_POLICY), 'spectatorCapacity'],
        label: 'Temporary room policy'
    });
    if (overrides.spectatorCapacity !== undefined && overrides.spectatorCapacity !== 1) {
        throw new TypeError('Only one invited spectator is supported.');
    }
    const policy = { ...DEFAULT_TEMPORARY_ROOM_POLICY, ...overrides };
    for (const [field, setting] of Object.entries(policy)) {
        requirePositiveInteger(setting, field);
    }
    resolveTemporaryRoomCapacity(policy);
    assertGroupRetentionIntent({ mode: 'temporary', reconnectGraceMs: policy.emptyReturnWindowMs });
    if (policy.lifetimeMs > ROOM_GUEST_LIFETIME_MS || policy.emptyReturnWindowMs > policy.lifetimeMs) {
        throw new TypeError('Temporary room recovery must fit within the room lifetime and its creator lease.');
    }
    return workspaceId === undefined ? policy : {
        ...policy,
        workspaceId: assertValidRallarRouteId(workspaceId, 'workspaceId', 'Workspace ID')
    };
}

export function decodeGuestEventPolicy(value: unknown): GuestEventPolicy {
    const { maximumCourts = 4, courtDestinations, courtActivities, ...room } = requireRecord(
        value,
        'Guest event policy'
    );
    if (courtActivities !== undefined && (!Array.isArray(courtActivities) || !courtActivities.length)) {
        throw new TypeError('Expected an activity list for guest courts.');
    }
    requirePositiveInteger(maximumCourts, 'Maximum event courts');
    return {
        ...decodeTemporaryRoomPolicy({ defaultCapacity: 16, maximumCapacity: 32, ...room }),
        maximumCourts,
        ...(courtDestinations !== undefined && { courtDestinations: decodeCourtDestinations(courtDestinations) }),
        ...(courtActivities && { courtActivities: courtActivities.map((id) => assertValidRallarRouteId(id)) })
    };
}

export function resolveTemporaryRoomCapacity(
    policy: Pick<TemporaryRoomPolicy, 'defaultCapacity' | 'maximumCapacity'>,
    requested: number = policy.defaultCapacity
): number {
    requirePositiveInteger(requested, 'Temporary room capacity');
    if (requested > policy.maximumCapacity) {
        throw new TypeError('Temporary room capacity exceeds the app maximum.');
    }
    return requested;
}
