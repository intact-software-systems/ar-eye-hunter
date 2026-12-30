import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import { requireExactKeys, requireRecord } from '../exact-object-decoding.ts';
import type { GroupRef } from '../group-types.ts';

export interface AdminRoomCloseResponse {
    readonly groupRef: GroupRef;
    /** Whether the room had closed before this request, which then changed nothing. */
    readonly alreadyClosed: boolean;
}

export function decodeAdminRoomCloseResponse(value: unknown): AdminRoomCloseResponse {
    const label = 'Room close result';
    const result = requireRecord(value, label);
    requireExactKeys(result, ['groupRef', 'alreadyClosed'], label);
    if (typeof result.alreadyClosed !== 'boolean') {
        throw new TypeError(`${label} alreadyClosed must be a boolean`);
    }
    return { groupRef: decodeExactGroupRef(result.groupRef, label), alreadyClosed: result.alreadyClosed };
}
