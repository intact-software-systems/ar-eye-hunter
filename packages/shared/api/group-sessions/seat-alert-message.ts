import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import { requireExactKeys, requirePositiveInteger, requireRecord } from '../exact-object-decoding.ts';
import type { GroupRef } from '../group-types.ts';

export type SeatAlertMessage =
    | { readonly type: 'rallar-seat-ready'; readonly room: GroupRef; readonly tag: string; readonly offerRevision: number }
    | { readonly type: 'rallar-standby-open'; readonly room: GroupRef; readonly tag: string };

export function decodeSeatAlertMessage(value: unknown): SeatAlertMessage {
    const row = requireRecord(value, 'Seat notification');
    if (typeof row.tag !== 'string' || !/^[0-9a-f]{32}$/u.test(row.tag)) throw new TypeError('Invalid seat notification tag.');
    const room = decodeExactGroupRef(row.room, 'Seat notification room');
    if (row.type === 'rallar-standby-open') {
        requireExactKeys(row, ['type', 'room', 'tag'], 'Standby opening notification');
        return { type: row.type, room, tag: row.tag };
    }
    requireExactKeys(row, ['type', 'room', 'offerRevision', 'tag'], 'Seat offer notification');
    if (row.type !== 'rallar-seat-ready') throw new TypeError('Invalid seat notification type.');
    requirePositiveInteger(row.offerRevision, 'Seat offer revision');
    return { type: row.type, room, offerRevision: Number(row.offerRevision), tag: row.tag };
}
