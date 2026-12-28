import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeNearbyHandle, decodeNearbyLabel, NEARBY_ROOM_LIMIT } from '@shared/api/nearby/nearby-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import { computeRuntimeStateGuardedBatchWrite } from '../../runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import type { RuntimeStateGuardedBatchGuard } from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateConditionalBatch } from '../../runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import {
    groupStateChildStorageKeySuffix,
    groupStateGroupStorageKey,
    groupStateScopeStorageKey
} from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { decodeNearbyNetwork } from './nearby-command.ts';
import type { NearbyRoomAuthority, NearbyRoomIssuer } from './read-nearby-room.ts';

export interface NearbyLease extends NearbyRoomIssuer {
    readonly network: string;
    readonly hostGeneration: string;
    readonly handle: string;
    readonly label: string;
    readonly expiresAtEpochMs: number;
}

interface Slot {
    readonly groupId: string;
    readonly expiresAtEpochMs: number;
}

interface Observation<T> {
    readonly namespace: string;
    readonly key: string;
    readonly entry: RuntimeStateEntry | undefined;
    readonly value: T;
}

export interface NearbyStorageRead {
    readonly lease: Observation<NearbyLease | null>;
    readonly index: Observation<readonly Slot[]>;
}

const LEASES = 'nearby:leases';
const NETWORKS = 'nearby:networks';
export const NEARBY_LEASE_MS = 60_000;

export async function readNearbyLease(
    runtime: Pick<RuntimeStateRepositoryLike, 'findEntry'>,
    roomRef: GroupRef
): Promise<Observation<NearbyLease | null>> {
    const key = groupStateGroupStorageKey(roomRef);
    const entry = await runtime.findEntry(LEASES, key);
    const value = entry ? decodeLease(entry, roomRef) : null;
    return { namespace: LEASES, key, entry, value };
}

function decodeLease(entry: RuntimeStateEntry, roomRef: GroupRef): NearbyLease | null {
    const lease = requireRecord(JSON.parse(entry.value), 'Nearby lease');
    if (lease.stopped === true) {
        requireExactKeys(lease, ['roomRef', 'stopped', 'handle', 'expiresAtEpochMs'], 'Withdrawn lease');
        decodeNearbyHandle(lease.handle);
    }
    else {
        requireExactKeys(lease, [
            'roomRef',
            'principalId',
            'sessionId',
            'network',
            'hostGeneration',
            'handle',
            'label',
            'expiresAtEpochMs'
        ], 'Nearby lease');
    }
    requireEpoch(lease.expiresAtEpochMs, 'Nearby expiry');
    if (
        !isSameGroupRef(decodeExactGroupRef(lease.roomRef, 'Nearby lease'), roomRef) ||
        entry.key !== groupStateGroupStorageKey(roomRef) || entry.expireAtTimestamp !== lease.expiresAtEpochMs
    ) {
        throw new TypeError('Nearby lease scope or lifetime differs from its storage slot');
    }
    if (lease.stopped === true) {
        return null;
    }
    requireString(lease.principalId, 'Nearby host');
    requireString(lease.sessionId, 'Nearby session');
    requireString(lease.hostGeneration, 'Nearby host generation');
    return {
        roomRef,
        principalId: lease.principalId,
        sessionId: lease.sessionId,
        network: decodeNearbyNetwork(lease.network),
        hostGeneration: lease.hostGeneration,
        handle: decodeNearbyHandle(lease.handle),
        label: decodeNearbyLabel(lease.label),
        expiresAtEpochMs: lease.expiresAtEpochMs
    };
}

export async function readNearbyIndex(
    runtime: Pick<RuntimeStateRepositoryLike, 'findEntry'>,
    scope: StateScope,
    network: string
): Promise<Observation<readonly Slot[]>> {
    const key = groupStateScopeStorageKey(scope) +
        groupStateChildStorageKeySuffix('network', decodeNearbyNetwork(network));
    const entry = await runtime.findEntry(NETWORKS, key);
    const value = entry ? decodeIndex(entry, key) : [];
    return { namespace: NETWORKS, key, entry, value };
}

function decodeIndex(entry: RuntimeStateEntry, key: string): readonly Slot[] {
    const index = requireRecord(JSON.parse(entry.value), 'Nearby network');
    requireExactKeys(index, ['key', 'slots'], 'Nearby network');
    if (
        entry.key !== key || index.key !== key || !Array.isArray(index.slots) || index.slots.length > NEARBY_ROOM_LIMIT
    ) {
        throw new TypeError('Nearby network scope or size is invalid');
    }
    let previous = '';
    const slots = index.slots.map((value) => {
        const slot = requireRecord(value, 'Nearby slot');
        requireExactKeys(slot, ['groupId', 'expiresAtEpochMs'], 'Nearby slot');
        requireString(slot.groupId, 'Nearby room');
        requireEpoch(slot.expiresAtEpochMs, 'Nearby expiry');
        if (slot.groupId <= previous || slot.expiresAtEpochMs > entry.expireAtTimestamp) {
            throw new TypeError('Nearby slot order or expiry is invalid');
        }
        previous = slot.groupId;
        return { groupId: slot.groupId, expiresAtEpochMs: slot.expiresAtEpochMs };
    });
    return slots;
}

export function computeNearbyStorage(read: NearbyStorageRead, authority: NearbyRoomAuthority, change: {
    readonly lease: NearbyLease | {
        readonly roomRef: GroupRef;
        readonly stopped: true;
        readonly handle: string;
        readonly expiresAtEpochMs: number;
    };
    readonly slots: readonly Slot[];
}): RuntimeStateConditionalBatch {
    const { lease, slots } = change;
    const expiry = Math.max(lease.expiresAtEpochMs, ...slots.map((slot) => slot.expiresAtEpochMs));
    const index = toGuard(read.index, JSON.stringify({ key: read.index.key, slots }), expiry);
    return {
        creation: null,
        batch: computeRuntimeStateGuardedBatchWrite({
            guard: toGuard(read.lease, JSON.stringify(lease), lease.expiresAtEpochMs),
            effects: [{ effectId: 'network', ...index }, ...authority.fences]
        }),
        inserts: []
    };
}

function toGuard<T>(
    observed: Observation<T>,
    value: string,
    expireAtTimestamp: number
): RuntimeStateGuardedBatchGuard {
    const { namespace, key, entry } = observed;
    const write = { namespace, key, value, expireAtTimestamp };
    return entry
        ? { ...write, operation: 'update-exact', expectedRevision: entry.revision, expectedValue: entry.value }
        : { ...write, operation: 'insert' };
}
