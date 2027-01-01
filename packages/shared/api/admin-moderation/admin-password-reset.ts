import { requireEpoch, requireExactKeys, requireRecord, requireString } from '../exact-object-decoding.ts';

/** A code for the administrator to pass on: with it the player sets a new password. */
export interface AdminPasswordResetResponse {
    readonly clientId: string;
    readonly username: string;
    readonly code: string;
    readonly expiresAtEpochMs: number;
}

export function decodeAdminPasswordResetResponse(value: unknown): AdminPasswordResetResponse {
    const label = 'Password reset result';
    const result = requireRecord(value, label);
    requireExactKeys(result, ['clientId', 'username', 'code', 'expiresAtEpochMs'], label);
    requireString(result.clientId, `${label} clientId`);
    requireString(result.username, `${label} username`);
    requireString(result.code, `${label} code`);
    requireEpoch(result.expiresAtEpochMs, `${label} expiresAtEpochMs`);
    return {
        clientId: result.clientId,
        username: result.username,
        code: result.code,
        expiresAtEpochMs: result.expiresAtEpochMs
    };
}
