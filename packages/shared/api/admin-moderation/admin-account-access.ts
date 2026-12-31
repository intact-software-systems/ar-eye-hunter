import { requireEpoch, requireExactKeys, requireRecord, requireString } from '../exact-object-decoding.ts';

/** The account an administrator blocks or unblocks: exactly one of the two. */
export type AdminAccountTargetRequest =
    | Readonly<{ username: string; }>
    | Readonly<{ clientId: string; }>;

export interface AdminAccountAccessResponse {
    readonly clientId: string;
    readonly username: string;
    readonly blocked: boolean;
    /** How many signed-in sessions this request ended. */
    readonly endedSessionCount: number;
}

export function decodeAdminAccountAccessResponse(value: unknown): AdminAccountAccessResponse {
    const label = 'Account access result';
    const result = requireRecord(value, label);
    requireExactKeys(result, ['clientId', 'username', 'blocked', 'endedSessionCount'], label);
    requireString(result.clientId, `${label} clientId`);
    requireString(result.username, `${label} username`);
    requireEpoch(result.endedSessionCount, `${label} endedSessionCount`);
    if (typeof result.blocked !== 'boolean') {
        throw new TypeError(`${label} blocked must be a boolean`);
    }
    return {
        clientId: result.clientId,
        username: result.username,
        blocked: result.blocked,
        endedSessionCount: result.endedSessionCount
    };
}
