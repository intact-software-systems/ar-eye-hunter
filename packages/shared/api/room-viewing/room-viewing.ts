import { requireEpoch, requireExactKeys, requireRecord, requireString } from '../exact-object-decoding.ts';
import {
    computePresentRoomPlayers,
    isPresentRoomPlayer,
    type RoomPlayerSession
} from '../group-presence/present-room-players.ts';
import type { GroupRef, GroupSnapshot, PrincipalId } from '../group-types.ts';

/** What the server keeps of a room whose players agreed, all or some of them, that outsiders may view it. */
export interface RoomViewingRecord {
    readonly roomRef: GroupRef;
    /** Names the viewing to an outsider and says nothing of the room. A withdrawal replaces it for good. */
    readonly viewingId: string;
    readonly agreedPrincipalIds: readonly PrincipalId[];
}

export interface RoomViewingState {
    readonly snapshot: GroupSnapshot;
    readonly record: RoomViewingRecord | null;
    readonly nowEpochMs: number;
}

/** Whether outsiders may view the room now. */
export interface RoomViewing {
    readonly agreedCount: number;
    readonly playerCount: number;
    readonly open: boolean;
}

export namespace RoomViewing {
    /** What one member of the room may know: counts, and nobody else's choice by name. */
    export interface Member extends RoomViewing {
        /** Whether this member has agreed. */
        readonly agreed: boolean;
        /** Only for a present player, and only while the viewing is open. */
        readonly viewingId: string | null;
    }
}

/** Open while every present player has agreed: one who has not, a newcomer too, stops it by being there. */
export function computeRoomViewing({ snapshot, record, nowEpochMs }: RoomViewingState): RoomViewing {
    const players = computePresentRoomPlayers(snapshot, nowEpochMs);
    const agreedCount = players.filter(({ principalId }) => hasAgreed(record, principalId)).length;
    return { agreedCount, playerCount: players.length, open: players.length > 0 && agreedCount === players.length };
}

export function computeMemberRoomViewing(state: RoomViewingState, member: RoomPlayerSession): RoomViewing.Member {
    const viewing = computeRoomViewing(state);
    const isPlayer = isPresentRoomPlayer(state.snapshot, member, state.nowEpochMs);
    return {
        ...viewing,
        agreed: hasAgreed(state.record, member.principalId),
        viewingId: viewing.open && isPlayer && state.record ? state.record.viewingId : null
    };
}

export function hasAgreed(record: RoomViewingRecord | null, principalId: PrincipalId): boolean {
    return record?.agreedPrincipalIds.includes(principalId) ?? false;
}

export function decodeMemberRoomViewing(value: unknown): RoomViewing.Member {
    const viewing = requireRecord(value, 'Room viewing');
    requireExactKeys(viewing, ['agreed', 'agreedCount', 'playerCount', 'open', 'viewingId'], 'Room viewing');
    const { agreed, agreedCount, playerCount, open, viewingId } = viewing;
    requireEpoch(agreedCount, 'Agreed room players');
    requireEpoch(playerCount, 'Present room players');
    if (typeof agreed !== 'boolean' || typeof open !== 'boolean') {
        throw new TypeError('Room viewing needs to say who agreed and whether it is open');
    }
    if (viewingId !== null) {
        requireString(viewingId, 'Room viewing id');
    }
    if (open !== (playerCount > 0 && agreedCount === playerCount) || agreedCount > playerCount) {
        throw new TypeError('Room viewing contradicts its players');
    }
    if (viewingId !== null && !open) {
        throw new TypeError('A stopped room viewing names no id');
    }
    return { agreed, agreedCount, playerCount, open, viewingId };
}
