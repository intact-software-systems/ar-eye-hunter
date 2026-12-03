import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import { requireExactKeys, requirePositiveInteger, requireRecord } from '../exact-object-decoding.ts';
import type { GroupRef } from '../group-types.ts';

export interface SeatAlertMessage {
    readonly type: 'rallar-seat-ready';
    readonly room: GroupRef;
    readonly offerRevision: number;
    readonly tag: string;
}

export function decodeSeatAlertMessage(value: unknown): SeatAlertMessage {
    const row = requireRecord(value, 'Seat notification');
    requireExactKeys(row, ['type', 'room', 'offerRevision', 'tag'], 'Seat notification');
    if (row.type !== 'rallar-seat-ready' || typeof row.tag !== 'string' || !/^[0-9a-f]{32}$/u.test(row.tag)) throw new TypeError('Invalid scheduled seat notification.');
    requirePositiveInteger(row.offerRevision, 'Seat offer revision');
    return { type: row.type, room: decodeExactGroupRef(row.room, 'Seat notification room'), offerRevision: Number(row.offerRevision), tag: row.tag };
}
