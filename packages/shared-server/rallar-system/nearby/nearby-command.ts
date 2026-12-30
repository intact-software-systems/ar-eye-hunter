import {
    requireEpoch,
    requireExactKeys,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import {
    decodeNearbyHandle,
    decodeNearbyRoomRequest,
    decodeNearbyRoomResult,
    type NearbyRoomRequest,
    type NearbyRoomResult
} from '@shared/api/nearby/nearby-room.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import type { NearbyRoomIssuer } from './read-nearby-room.ts';

/** Network lookup keys rotate. A lease that is still valid can be stored under the key of one lease lifetime ago. */
export interface NearbyNetworks {
    readonly current: string;
    /** Equal to `current` unless the key rotated within the last lease lifetime. */
    readonly previous: string;
}

export interface NearbySubmission extends NearbyRoomIssuer {
    readonly network: string;
    readonly requestId: string;
    readonly request: NearbyRoomRequest;
}

export interface NearbyCommand extends NearbySubmission {
    readonly precondition: string | null;
    readonly captured: { readonly handle: string; readonly expiresAtEpochMs: number; } | null;
}

export function decodeNearbyCommand(value: unknown): NearbyCommand {
    const command = requireRecord(value, 'Nearby command');
    requireExactKeys(
        command,
        ['roomRef', 'principalId', 'sessionId', 'network', 'requestId', 'request', 'precondition', 'captured'],
        'Nearby command'
    );
    requireString(command.principalId, 'Nearby principal');
    requireString(command.sessionId, 'Nearby session');
    requireString(command.requestId, 'Nearby request ID');
    if (command.precondition !== null) {
        requireString(command.precondition, 'Nearby precondition');
    }
    const request = decodeNearbyRoomRequest(command.request);
    let captured: NearbyCommand['captured'] = null;
    if (command.captured !== null) {
        if (command.precondition === null) {
            throw new TypeError('Nearby admission is missing its precondition');
        }
        const capture = requireRecord(command.captured, 'Nearby capture');
        requireExactKeys(capture, ['handle', 'expiresAtEpochMs'], 'Nearby capture');
        requireEpoch(capture.expiresAtEpochMs, 'Nearby expiry');
        captured = { handle: decodeNearbyHandle(capture.handle), expiresAtEpochMs: capture.expiresAtEpochMs };
        if (request.action !== 'advertise' && request.handle !== captured.handle) {
            throw new TypeError('Nearby handle differs from the retained request');
        }
    }
    return {
        roomRef: decodeExactGroupRef(command.roomRef, 'Nearby destination'),
        principalId: command.principalId,
        sessionId: command.sessionId,
        network: decodeNearbyNetwork(command.network),
        requestId: command.requestId,
        precondition: command.precondition,
        request,
        captured
    };
}

export function decodeNearbyNetwork(value: unknown): string {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
        throw new TypeError('Expected an opaque network lookup key');
    }
    return value;
}

export function decodeNearbyResult(value: unknown, command: NearbyCommand): NearbyRoomResult {
    const result = decodeNearbyRoomResult(value);
    if (
        result.status === 'active' && (
            command.request.action === 'stop' ||
            result.handle !== command.captured?.handle ||
            result.expiresAtEpochMs !== command.captured.expiresAtEpochMs
        )
    ) {
        throw new TypeError('Nearby result differs from captured lease');
    }
    if (
        result.status === 'stopped' && command.request.action !== 'stop' ||
        result.status === 'limit' && command.request.action === 'stop'
    ) {
        throw new TypeError('Nearby result differs from operation');
    }
    return result;
}
