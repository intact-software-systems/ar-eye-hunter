import { decodeAppChosenId } from '../../encoding/decode-app-chosen-id.ts';
import { isApiJsonObject, type ApiJsonObject } from '../api-json-value.ts';
import { requireExactKeys, requireOneOf, requireRecord } from '../exact-object-decoding.ts';

/** The room topic that one player sends the public view on, in its messages' topic and type. */
export const ROOM_VIEW_TOPIC = 'room.viewing';

/** The most that one view may take with its subject, as the JSON the player sends. */
export const ROOM_VIEW_MAX_BYTES = 16 * 1_024;

/** How often the player who sends the view repeats it while it does not change, so that a new viewer gets it too. */
export const ROOM_VIEW_REPEAT_MS = 3_000;

/**
 * After this long without a view the picture is old: a viewer's page shows none, a new viewer gets no earlier view, and
 * the viewers are told that the viewing is paused.
 */
export const ROOM_VIEW_SILENCE_MS = 10_000;

/** How often a viewer is told again that there is nothing to show now, so that a dead connection can be told from a quiet one. */
export const ROOM_VIEWING_PAUSED_REPEAT_MS = 10_000;

/** How a viewer's connection ends when its viewing has ended or never was. Both read the same. */
export const ROOM_VIEWING_ENDED_CLOSE = { code: 4410, reason: 'viewing-ended' } as const;

/** Where a viewer listens, under the API's own address. */
export function toRoomViewingWatchPath<ViewingId extends string>(
    viewingId: ViewingId
): `/api/room-viewings/${ViewingId}/watch` {
    return `/api/room-viewings/${viewingId}/watch`;
}

/** What a player's page sends to the room: what the app lets everybody see of the subject the players agreed to show. */
export interface RoomView {
    readonly subjectId: string;
    readonly view: ApiJsonObject;
}

export function decodeRoomView(value: unknown): RoomView {
    const roomView = requireRecord(value, 'Room view');
    requireExactKeys(roomView, ['subjectId', 'view'], 'Room view');
    return {
        subjectId: decodeAppChosenId(roomView.subjectId, 'Room view subject'),
        view: decodeView(roomView.view)
    };
}

/**
 * All that a viewer ever gets. Nothing in it says which room this is or who is in it, unless the app's view does.
 * `paused`: there is nothing to show now, because not every player agrees, no player is present, or no page sends.
 */
export type RoomViewingFrame =
    | { readonly kind: 'view'; readonly view: ApiJsonObject; }
    | { readonly kind: 'paused'; };

export function decodeRoomViewingFrame(value: unknown): RoomViewingFrame {
    const frame = requireRecord(value, 'Room viewing frame');
    const kind = requireOneOf(frame.kind, ['view', 'paused'], 'Room viewing frame kind');
    if (kind === 'paused') {
        requireExactKeys(frame, ['kind'], 'Paused room viewing frame');
        return { kind };
    }
    requireExactKeys(frame, ['kind', 'view'], 'Room viewing frame');
    return { kind, view: decodeView(frame.view) };
}

function decodeView(value: unknown): ApiJsonObject {
    if (!isApiJsonObject(value)) {
        throw new TypeError('A room view is a JSON object');
    }
    return value;
}
