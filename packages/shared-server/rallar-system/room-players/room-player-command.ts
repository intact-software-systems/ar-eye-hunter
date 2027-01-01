import { requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { RoomPlayerSession } from '@shared/api/group-presence/present-room-players.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { encodeJsonWireValue, type JsonWireValue } from '../protocol/json-wire-identity.ts';

/** Who asks for a change, from which session, and under which request id. */
export interface RoomPlayerRequest extends RoomPlayerSession {
    readonly requestId: string;
}

/** One player's change of something the room keeps, asked for from the player's own session. */
export interface RoomPlayerCommand<Change> extends RoomPlayerRequest {
    readonly change: Change;
}

export function decodeRoomPlayerCommand<Change>(
    value: unknown,
    decodeChange: (change: unknown) => Change,
    label: string
): RoomPlayerCommand<Change> {
    const command = requireRecord(value, label);
    requireExactKeys(command, ['roomRef', 'principalId', 'sessionId', 'requestId', 'change'], label);
    requireString(command.principalId, `${label} player`);
    requireString(command.sessionId, `${label} session`);
    requireString(command.requestId, `${label} request`);
    return {
        roomRef: decodeExactGroupRef(command.roomRef, label),
        principalId: command.principalId,
        sessionId: command.sessionId,
        requestId: assertApiMutationRequestId(command.requestId),
        change: decodeChange(command.change)
    };
}

export function toRoomPlayerBinding(
    { roomRef, principalId, requestId }: RoomPlayerRequest
): RallarServerAppInbox.Binding {
    return { contextId: computeSha256CanonicalJson({ roomRef, principalId }), resourceId: requestId };
}

/** The session and every fact the server captured are left out: a player who signs in again retries the same request. */
export function toRoomPlayerLogicalCommand<Change>(
    { roomRef, principalId, requestId, change }: RoomPlayerCommand<Change>
): JsonWireValue {
    return encodeJsonWireValue({ roomRef, principalId, requestId, change });
}
