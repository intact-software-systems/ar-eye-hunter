import { NEARBY_ROOM_LIMIT, type NearbyRoomResult } from '@shared/api/nearby/nearby-room.ts';

import type { RuntimeStateConditionalBatch } from '../../runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import type { RuntimeStateEntry } from '../../runtime-state/runtime-state-repository.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import type { NearbyCommand } from './nearby-command.ts';
import {
    computeNearbyStorage,
    NEARBY_LEASE_MS,
    type NearbyLease,
    type NearbyStorageRead
} from './nearby-storage.ts';
import type { NearbyRoomAuthority } from './read-nearby-room.ts';

export interface NearbyRead extends NearbyStorageRead {
    readonly command: NearbyCommand;
    readonly authority: NearbyRoomAuthority | null;
    readonly nowEpochMs: number;
}

export interface NearbyChange {
    readonly result: NearbyRoomResult;
    readonly storage: RuntimeStateConditionalBatch | null;
    readonly validBeforeEpochMs: number | null;
}

export function computeNearbyPrecondition(hostGeneration: string, predecessor: RuntimeStateEntry | undefined): string {
    return computeSha256CanonicalJson({
        hostGeneration,
        predecessor: predecessor ? { revision: predecessor.revision, value: predecessor.value } : null
    });
}

export function computeNearbyChange(read: NearbyRead): NearbyChange {
    const unavailable: NearbyChange = { result: { status: 'unavailable' }, storage: null, validBeforeEpochMs: null };
    const { command, authority, nowEpochMs } = read;
    const { roomRef, principalId, sessionId, network, captured, request } = command;
    if (!captured) {
        throw new TypeError('Nearby mutation missing retained lease facts');
    }
    if (!authority || captured.expiresAtEpochMs <= nowEpochMs) {
        return unavailable;
    }
    // A withdrawal still applies to a concurrent renewal of the same handle.
    const predecessor = request.action === 'stop' ? undefined : read.lease.entry;
    if (command.precondition !== computeNearbyPrecondition(authority.hostGeneration, predecessor)) {
        return unavailable;
    }

    let validBeforeEpochMs = Math.min(authority.validBeforeEpochMs, captured.expiresAtEpochMs);
    let label: string;
    if (request.action === 'advertise') {
        label = request.label;
    }
    else {
        const current = read.lease.value;
        if (
            !current || current.handle !== request.handle ||
            current.sessionId !== sessionId || current.principalId !== principalId ||
            authority.hostGeneration !== current.hostGeneration || current.expiresAtEpochMs <= nowEpochMs
        ) {
            return unavailable;
        }
        if (request.action === 'stop') {
            return computeWithdrawal(read, authority, current);
        }
        if (current.expiresAtEpochMs > captured.expiresAtEpochMs) {
            return unavailable;
        }
        validBeforeEpochMs = Math.min(validBeforeEpochMs, current.expiresAtEpochMs);
        label = current.label;
    }
    const slots = otherLiveSlots(read);
    if (slots.length >= NEARBY_ROOM_LIMIT) {
        return { result: { status: 'limit' }, storage: null, validBeforeEpochMs: null };
    }
    const lease: NearbyLease = {
        roomRef,
        principalId,
        sessionId,
        network,
        hostGeneration: authority.hostGeneration,
        label,
        ...captured
    };
    slots.push({ groupId: roomRef.groupId, expiresAtEpochMs: lease.expiresAtEpochMs });
    slots.sort((a, b) => a.groupId < b.groupId ? -1 : a.groupId > b.groupId ? 1 : 0);
    return {
        result: { status: 'active', ...captured },
        storage: computeNearbyStorage(read, authority, { lease, slots }),
        validBeforeEpochMs
    };
}

function otherLiveSlots(read: NearbyRead) {
    return read.index.value.filter((slot) =>
        slot.groupId !== read.command.roomRef.groupId && slot.expiresAtEpochMs > read.nowEpochMs
    );
}

// Keep absence distinct from withdrawal until every earlier publish has expired.
function computeWithdrawal(read: NearbyRead, authority: NearbyRoomAuthority, current: NearbyLease): NearbyChange {
    const lease = {
        roomRef: current.roomRef,
        stopped: true as const,
        handle: current.handle,
        expiresAtEpochMs: read.nowEpochMs + NEARBY_LEASE_MS
    };
    return {
        result: { status: 'stopped' },
        storage: computeNearbyStorage(read, authority, { lease, slots: otherLiveSlots(read) }),
        validBeforeEpochMs: null
    };
}
