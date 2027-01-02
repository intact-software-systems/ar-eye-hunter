import { decodeAppChosenId } from '../../encoding/decode-app-chosen-id.ts';
import { requireExactKeys, requireOneOf, requireRecord, requireString } from '../exact-object-decoding.ts';

export namespace RoomViewingChange {
    export interface Agree {
        readonly action: 'agree';
        /** What would be shown, by an id that the app chooses, for example the match. */
        readonly subjectId: string;
        /** The subject that the player saw as the room's current one. Only that one gives way to another. */
        readonly replaces: string | null;
        /** From the viewing that the player decided on. Without it an agreement could outlive a later withdrawal. */
        readonly choiceToken: string;
    }

    export interface Withdraw {
        readonly action: 'withdraw';
    }

    /** What the server decided for one request id; a retry with that id gets the same outcome. */
    export type Outcome =
        | { readonly status: 'agreed' | 'withdrawn'; }
        | { readonly status: 'refused'; readonly code: Refusal; };

    export type Refusal = typeof ROOM_VIEWING_REFUSALS[number];
}

/** A player decides only for itself. */
export type RoomViewingChange = RoomViewingChange.Agree | RoomViewingChange.Withdraw;

export const ROOM_VIEWING_REFUSALS = ['not-present-player', 'not-member', 'stale-choice', 'stale-subject'] as const;

export function decodeRoomViewingChange(value: unknown): RoomViewingChange {
    const change = requireRecord(value, 'Room viewing change');
    const action = requireOneOf(change.action, ['agree', 'withdraw'], 'Room viewing action');
    if (action === 'withdraw') {
        requireExactKeys(change, ['action'], 'Room viewing withdrawal');
        return { action };
    }
    requireExactKeys(change, ['action', 'subjectId', 'replaces', 'choiceToken'], 'Room viewing agreement');
    requireString(change.choiceToken, 'Room viewing choice token');
    return {
        action,
        subjectId: decodeAppChosenId(change.subjectId, 'Room viewing subject'),
        replaces: change.replaces === null
            ? null
            : decodeAppChosenId(change.replaces, 'Replaced room viewing subject'),
        choiceToken: change.choiceToken
    };
}

export function decodeRoomViewingOutcome(value: unknown): RoomViewingChange.Outcome {
    const outcome = requireRecord(value, 'Room viewing outcome');
    const status = requireOneOf(outcome.status, ['agreed', 'withdrawn', 'refused'], 'Room viewing outcome status');
    if (status !== 'refused') {
        requireExactKeys(outcome, ['status'], 'Room viewing outcome');
        return { status };
    }
    requireExactKeys(outcome, ['status', 'code'], 'Refused room viewing change');
    return { status, code: requireOneOf(outcome.code, ROOM_VIEWING_REFUSALS, 'Room viewing refusal') };
}
