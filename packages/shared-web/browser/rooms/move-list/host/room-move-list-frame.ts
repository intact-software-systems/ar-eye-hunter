import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import {
    decodeRoomMoveListChange,
    decodeRoomMoveListOutcome,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import {
    decodeRoomMove,
    decodeRoomMoveList,
    decodeRoomMoveListReports
} from '@shared/api/room-move-lists/room-move-list.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import type { RoomMoveListLog } from './room-move-list-log.ts';

export namespace RoomMoveListFrame {
    /** A player asks the host for one change. */
    export interface Change {
        readonly kind: 'change';
        readonly epoch: number;
        readonly requestId: string;
        readonly change: RoomMoveListChange;
    }

    /**
     * The host's answer to a change it refused. An accepted one is answered by the list, so an answer stays small however
     * many reports there are. `outcome` is null when the request ID already belongs to another change.
     */
    export interface Answer {
        readonly kind: 'answer';
        readonly epoch: number;
        readonly requestId: string;
        readonly outcome: RoomMoveListChange.Outcome | null;
    }

    /** What the sender holds. A new host asks every browser with it; a browser confirms what it received with it. */
    export interface Have {
        readonly kind: 'have';
        readonly epoch: number;
        readonly have: RoomMoveListLog.Position | null;
        /** Whether the sender waits for what comes after it. */
        readonly asks: boolean;
    }

    /** Entries that follow `after`, or a log from its opening when it is null. */
    export interface Part {
        readonly kind: 'part';
        readonly epoch: number;
        readonly after: RoomMoveListLog.Position | null;
        readonly entries: readonly RoomMoveListLog.Entry[];
        /** Whether the sender holds further entries. */
        readonly hasMore: boolean;
        /** The digest the receiver named as its newest when the sender does not know it; else null. */
        readonly lacks: string | null;
    }
}

export type RoomMoveListFrame =
    | RoomMoveListFrame.Change
    | RoomMoveListFrame.Answer
    | RoomMoveListFrame.Have
    | RoomMoveListFrame.Part;

export function decodeRoomMoveListFrame(value: unknown): RoomMoveListFrame {
    const frame = requireRecord(value, 'Room move list frame');
    const kind = requireOneOf(frame.kind, ['change', 'answer', 'have', 'part'], 'Room move list frame kind');
    requirePositiveInteger(frame.epoch, 'Room move list frame epoch');
    const { epoch } = frame;
    switch (kind) {
        case 'change':
            requireString(frame.requestId, 'Room move list request id');
            return { kind, epoch, requestId: frame.requestId, change: decodeRoomMoveListChange(frame.change) };
        case 'answer':
            requireString(frame.requestId, 'Room move list request id');
            return {
                kind,
                epoch,
                requestId: frame.requestId,
                outcome: frame.outcome === null ? null : decodeRoomMoveListOutcome(frame.outcome)
            };
        case 'have':
            return { kind, epoch, have: decodePosition(frame.have), asks: frame.asks === true };
        case 'part':
            if (frame.lacks !== null) {
                requireString(frame.lacks, 'Room move list digest');
            }
            return {
                kind,
                epoch,
                after: decodePosition(frame.after),
                entries: decodeRoomMoveListEntries(frame.entries),
                hasMore: frame.hasMore === true,
                lacks: frame.lacks
            };
    }
}

/** Checks the entries and returns them as they came: a digest covers the text of an entry, the order of its keys included. */
export function decodeRoomMoveListEntries(value: unknown): readonly RoomMoveListLog.Entry[] {
    if (!Array.isArray(value)) {
        throw new TypeError('Room move list entries must be a list');
    }
    return value.map(decodeEntry);
}

function decodeEntry(value: unknown): RoomMoveListLog.Entry {
    const entry = requireRecord(value, 'Room move list entry');
    requireExactKeys(entry, ['revision', 'epoch', 'change'], 'Room move list entry');
    requirePositiveInteger(entry.revision, 'Room move list revision');
    requirePositiveInteger(entry.epoch, 'Room move list entry epoch');
    return { revision: entry.revision, epoch: entry.epoch, change: decodeEntryChange(entry.change) };
}

function decodeEntryChange(value: unknown): RoomMoveListLog.Change {
    const change = requireRecord(value, 'Room move list entry change');
    const kind = requireOneOf(
        change.kind,
        ['opening', 'move', 'report', 'successor', 'host'],
        'Room move list entry kind'
    );
    switch (kind) {
        case 'opening':
            requireString(change.hostPrincipalId, 'Room move list host');
            decodeOpenedList(change.list);
            break;
        case 'move':
            requireString(change.requestId, 'Room move request id');
            decodeRoomMove(change.move);
            break;
        case 'report':
            decodeRoomMoveListReports([change.report]);
            break;
        case 'successor':
            if (change.principalId !== null) {
                requireString(change.principalId, 'Room move list successor');
            }
            break;
        case 'host':
            requireString(change.principalId, 'Room move list host');
            requireBoolean(change.isOver, 'Room move list end');
            break;
    }
    return value as RoomMoveListLog.Change;
}

function decodeOpenedList(value: unknown): void {
    const { roomRef, listBytes, reports, ...list } = requireRecord(value, 'Opened room move list');
    decodeExactGroupRef(roomRef, 'Opened room move list room');
    const { lastNumber } = decodeRoomMoveList({ ...list, result: null });
    if (lastNumber !== 0 || listBytes !== 0 || decodeRoomMoveListReports(reports).length > 0) {
        throw new TypeError('A room move list opens empty');
    }
}

function decodePosition(value: unknown): RoomMoveListLog.Position | null {
    if (value === null) {
        return null;
    }
    const position = requireRecord(value, 'Room move list position');
    requirePositiveInteger(position.revision, 'Room move list revision');
    requireEpoch(position.epoch, 'Room move list position epoch');
    requireString(position.digest, 'Room move list digest');
    return { revision: position.revision, epoch: position.epoch, digest: position.digest };
}

function requireBoolean(value: unknown, label: string): asserts value is boolean {
    if (typeof value !== 'boolean') {
        throw new TypeError(`${label} must be true or false`);
    }
}
