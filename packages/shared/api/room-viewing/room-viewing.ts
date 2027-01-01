import { decodeAppChosenId } from '../../encoding/decode-app-chosen-id.ts';
import { requireEpoch, requireExactKeys, requireRecord, requireString } from '../exact-object-decoding.ts';
import {
    computeRoomPlayers,
    isPresentRoomPlayer,
    type RoomPlayerSession
} from '../group-presence/present-room-players.ts';
import { toParticipationKey } from '../group-presence/to-participation-key.ts';
import type { GroupMember, GroupRef, GroupSnapshot, PrincipalId } from '../group-types.ts';

export namespace RoomViewingRecord {
    export interface Agreement {
        readonly principalId: PrincipalId;
        /** The stay in which the player agreed. The agreement ends with it, without a write. */
        readonly participationKey: string;
    }
}

/** What the server keeps of a room whose players agreed, all or some of them, that outsiders may view it. */
export interface RoomViewingRecord {
    readonly roomRef: GroupRef;
    /** Names the viewing to an outsider and says nothing of the room. A withdrawal replaces it for good. */
    readonly viewingId: string;
    /** What the players agreed to show, by the app's own id. Another subject needs new agreements. */
    readonly subjectId: string;
    readonly agreements: readonly RoomViewingRecord.Agreement[];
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
        /** What the agreements are for; null while nobody has agreed. */
        readonly subjectId: string | null;
        /** Whether this member has agreed. */
        readonly agreed: boolean;
        /** Only for a present player, and only while the viewing is open. */
        readonly viewingId: string | null;
    }
}

/** Open while every player of the room has agreed, also the ones who are away, and at least one of them is present. */
export function computeRoomViewing({ snapshot, record, nowEpochMs }: RoomViewingState): RoomViewing {
    const players = computeRoomPlayers(snapshot, nowEpochMs);
    const agreedCount = players.filter(({ member }) => hasAgreed(record, member)).length;
    return {
        agreedCount,
        playerCount: players.length,
        open: agreedCount === players.length && players.some(({ presence }) => presence === 'present')
    };
}

export function computeMemberRoomViewing(state: RoomViewingState, reader: RoomPlayerSession): RoomViewing.Member {
    const viewing = computeRoomViewing(state);
    const isPlayer = isPresentRoomPlayer(state.snapshot, reader, state.nowEpochMs);
    const member = state.snapshot.members.find(({ principalId }) => principalId === reader.principalId);
    return {
        ...viewing,
        subjectId: state.record?.subjectId ?? null,
        agreed: member !== undefined && hasAgreed(state.record, member),
        viewingId: viewing.open && isPlayer && state.record ? state.record.viewingId : null
    };
}

/** Whether the member agreed in the stay and role that the member has now. */
export function hasAgreed(record: RoomViewingRecord | null, member: GroupMember): boolean {
    const key = toParticipationKey(member);
    return record?.agreements.some(({ participationKey }) => participationKey === key) ?? false;
}

export function decodeMemberRoomViewing(value: unknown): RoomViewing.Member {
    const viewing = requireRecord(value, 'Room viewing');
    requireExactKeys(
        viewing,
        ['subjectId', 'agreed', 'agreedCount', 'playerCount', 'open', 'viewingId'],
        'Room viewing'
    );
    const subjectId = viewing.subjectId === null ? null : decodeAppChosenId(viewing.subjectId, 'Room viewing subject');
    const { agreed, agreedCount, playerCount, open, viewingId } = viewing;
    requireEpoch(agreedCount, 'Agreed room players');
    requireEpoch(playerCount, 'Present room players');
    if (typeof agreed !== 'boolean' || typeof open !== 'boolean') {
        throw new TypeError('Room viewing needs to say who agreed and whether it is open');
    }
    if (viewingId !== null) {
        requireString(viewingId, 'Room viewing id');
    }
    if (agreedCount > playerCount || (open && (playerCount === 0 || agreedCount < playerCount))) {
        throw new TypeError('Room viewing contradicts its players');
    }
    if (viewingId !== null && !open) {
        throw new TypeError('A stopped room viewing names no id');
    }
    if (subjectId === null && (agreed || agreedCount > 0)) {
        throw new TypeError('An agreement names its subject');
    }
    return { subjectId, agreed, agreedCount, playerCount, open, viewingId };
}
