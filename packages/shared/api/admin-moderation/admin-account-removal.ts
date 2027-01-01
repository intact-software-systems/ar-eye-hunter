import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import { requireEpoch, requireExactKeys, requireRecord, requireString } from '../exact-object-decoding.ts';
import type { GroupRef } from '../group-types.ts';

/** The administrator names the account twice, because a removal cannot be undone. */
export interface AdminAccountRemovalRequest {
    readonly username: string;
    readonly confirmUsername: string;
}

export interface AdminAccountRemovalResponse {
    readonly clientId: string;
    readonly username: string;
    /** How many signed-in sessions this request ended. */
    readonly endedSessionCount: number;
    readonly removedAtEpochMs: number;
    /** When the last history event that names the account id is past its kept time. */
    readonly historyKeptUntilEpochMs: number;
    /** Rooms whose own rules let nobody leave now; the account id stays in their member list. */
    readonly keptRooms: readonly GroupRef[];
}

export function decodeAdminAccountRemovalRequest(value: unknown): AdminAccountRemovalRequest {
    const label = 'Account removal request';
    const request = requireRecord(value, label);
    requireExactKeys(request, ['username', 'confirmUsername'], label);
    requireString(request.username, `${label} username`);
    requireString(request.confirmUsername, `${label} confirmUsername`);
    return { username: request.username, confirmUsername: request.confirmUsername };
}

export function decodeAdminAccountRemovalResponse(value: unknown): AdminAccountRemovalResponse {
    const label = 'Account removal result';
    const result = requireRecord(value, label);
    requireExactKeys(result, [
        'clientId',
        'username',
        'endedSessionCount',
        'removedAtEpochMs',
        'historyKeptUntilEpochMs',
        'keptRooms'
    ], label);
    requireString(result.clientId, `${label} clientId`);
    requireString(result.username, `${label} username`);
    requireEpoch(result.endedSessionCount, `${label} endedSessionCount`);
    requireEpoch(result.removedAtEpochMs, `${label} removedAtEpochMs`);
    requireEpoch(result.historyKeptUntilEpochMs, `${label} historyKeptUntilEpochMs`);
    if (!Array.isArray(result.keptRooms)) {
        throw new TypeError(`${label} keptRooms must be a list`);
    }
    return {
        clientId: result.clientId,
        username: result.username,
        endedSessionCount: result.endedSessionCount,
        removedAtEpochMs: result.removedAtEpochMs,
        historyKeptUntilEpochMs: result.historyKeptUntilEpochMs,
        keptRooms: result.keptRooms.map((room) => decodeExactGroupRef(room, `${label} room`))
    };
}
