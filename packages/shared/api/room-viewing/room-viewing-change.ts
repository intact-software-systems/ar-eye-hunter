import { requireExactKeys, requireOneOf, requireRecord } from '../exact-object-decoding.ts';

/** A player decides only for itself. */
export interface RoomViewingChange {
    readonly action: 'agree' | 'withdraw';
}

export namespace RoomViewingChange {
    /** What the server decided for one request id; a retry with that id gets the same outcome. */
    export type Outcome =
        | { readonly status: 'agreed' | 'withdrawn'; }
        | { readonly status: 'refused'; readonly code: 'not-present-player'; };
}

export function decodeRoomViewingChange(value: unknown): RoomViewingChange {
    const change = requireRecord(value, 'Room viewing change');
    requireExactKeys(change, ['action'], 'Room viewing change');
    return { action: requireOneOf(change.action, ['agree', 'withdraw'], 'Room viewing action') };
}

export function decodeRoomViewingOutcome(value: unknown): RoomViewingChange.Outcome {
    const outcome = requireRecord(value, 'Room viewing outcome');
    const status = requireOneOf(outcome.status, ['agreed', 'withdrawn', 'refused'], 'Room viewing outcome status');
    if (status !== 'refused') {
        requireExactKeys(outcome, ['status'], 'Room viewing outcome');
        return { status };
    }
    requireExactKeys(outcome, ['status', 'code'], 'Refused room viewing change');
    return { status, code: requireOneOf(outcome.code, ['not-present-player'], 'Room viewing refusal') };
}
