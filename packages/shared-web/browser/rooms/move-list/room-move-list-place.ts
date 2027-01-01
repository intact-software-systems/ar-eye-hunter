import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

export namespace RoomMoveListPlace {
    /** Who runs the list: Rallar Server, or the browser of the room's appointed director. */
    export type Name = 'server' | 'host';

    export type Update =
        /** `moves` holds only moves not delivered before. A list with another id or opening time starts again at move one. */
        | {
            readonly status: 'current';
            readonly place: Name;
            readonly list: RoomMoveList | null;
            readonly moves: readonly RoomMoveList.Move[];
        }
        /** The list cannot be read or changed just now; nothing delivered before is withdrawn. */
        | {
            readonly status: 'stale';
            readonly place: Name;
            readonly error: string | null;
            /** Until when a host that lost its connection may return; null when no host is awaited. */
            readonly hostReturnsByEpochMs: number | null;
        }
        /** The host played and left, so this list takes no more moves. Another list may be opened. */
        | {
            readonly status: 'ended';
            readonly place: 'host';
            readonly reason: 'host-left';
            readonly list: RoomMoveList;
            readonly moves: readonly RoomMoveList.Move[];
        }
        /**
         * The host's list contradicts what this browser saw accepted: `lostMoves` are not in it. This page shows it until
         * another list opens or the host gets them back. It is not stored, so after a reload the host's list is `current`.
         */
        | {
            readonly status: 'diverged';
            readonly place: 'host';
            readonly list: RoomMoveList;
            readonly lostMoves: readonly RoomMoveList.Move[];
        };

    /**
     * No host answered in time. The change may still have been accepted: send it again with the same request ID. A list
     * on the server never answers this.
     */
    export interface Unanswered {
        readonly status: 'unanswered';
    }

    export type HandOver =
        | { readonly status: 'handed-over'; readonly principalId: string; }
        | {
            readonly status: 'refused';
            /** `successor-behind`: no answer from the successor that it holds the whole list. This browser is still the host. */
            readonly code: 'not-host' | 'no-successor' | 'successor-behind' | 'appointment-refused';
        };

    export interface HandOverInput {
        /** The player to hand over to; null leaves the choice to the list. */
        readonly principalId: string | null;
        /**
         * Aborted, it rejects the hand-over, and this browser stays the host. Once the room was asked to change its host it
         * is too late: a hand-over that still comes about is answered with `handed-over`.
         */
        readonly signal?: AbortSignal;
    }

    export interface ChangeInput {
        readonly change: RoomMoveListChange;
        readonly requestId: string;
        readonly signal: AbortSignal | undefined;
    }
}

/** One place a room's move list can run in. */
export interface RoomMoveListPlace {
    change(input: RoomMoveListPlace.ChangeInput): Promise<RoomMoveListChange.Outcome | RoomMoveListPlace.Unanswered>;
    read(fromNumber: number, signal: AbortSignal | undefined): Promise<RoomMoveList.Read>;
    watch(listener: (update: RoomMoveListPlace.Update) => void, signal: AbortSignal | undefined): () => void;
    handOver(input: RoomMoveListPlace.HandOverInput): Promise<RoomMoveListPlace.HandOver>;
    close(): void;
}
