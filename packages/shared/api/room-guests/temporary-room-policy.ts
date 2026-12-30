import { requireExactOptionalKeys, requirePositiveInteger, requireRecord } from '../exact-object-decoding.ts';
import { assertGroupRetentionIntent } from '../group-retention.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import { ROOM_GUEST_LIFETIME_MS } from './invitation.ts';

export interface TemporaryRoomPolicy {
    readonly defaultCapacity: number;
    readonly maximumCapacity: number;
    readonly lifetimeMs: number;
    readonly emptyReturnWindowMs: number;
    /** The most rooms any one application may have created within a creation window. */
    readonly creationLimit: number;
    /** The most rooms any one client address may have created within a creation window. */
    readonly creationLimitPerAddress: number;
    readonly creationWindowMs: number;
}

export interface GuestEventPolicy extends TemporaryRoomPolicy {
    readonly maximumCourts: number;
    readonly workspaceId?: string;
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
    const overrides = requireRecord(value, 'Temporary room policy');
    requireExactOptionalKeys({
        value: overrides,
        required: [],
        optional: Object.keys(DEFAULT_TEMPORARY_ROOM_POLICY),
        label: 'Temporary room policy'
    });
    const policy = { ...DEFAULT_TEMPORARY_ROOM_POLICY, ...overrides };
    for (const [field, setting] of Object.entries(policy)) {
        requirePositiveInteger(setting, field);
    }
    resolveTemporaryRoomCapacity(policy);
    assertGroupRetentionIntent({ mode: 'temporary', reconnectGraceMs: policy.emptyReturnWindowMs });
    if (policy.lifetimeMs > ROOM_GUEST_LIFETIME_MS || policy.emptyReturnWindowMs > policy.lifetimeMs) {
        throw new TypeError('Temporary room recovery must fit within the room lifetime and its creator lease.');
    }
    return policy;
}

export function decodeGuestEventPolicy(value: unknown): GuestEventPolicy {
    const { maximumCourts = 4, workspaceId, ...room } = requireRecord(value, 'Guest event policy');
    requirePositiveInteger(maximumCourts, 'Maximum event courts');
    return {
        ...decodeTemporaryRoomPolicy({ defaultCapacity: 16, maximumCapacity: 32, ...room }),
        maximumCourts,
        ...(workspaceId === undefined
            ? {}
            : { workspaceId: assertValidRallarRouteId(workspaceId, 'workspaceId', 'Workspace ID') })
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
