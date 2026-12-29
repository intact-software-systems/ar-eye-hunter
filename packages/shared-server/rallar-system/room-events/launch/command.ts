import {
    requireExactKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeEventOffer } from '@shared/api/room-events/decode-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { isGuestInvitationVerifier } from '@shared/api/room-guests/invitation.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { decodeJsonWireValue } from '../../protocol/json-wire-identity.ts';
import type { RoomEventActor } from '../room-event-command.ts';

interface Base {
    readonly lobby: GroupRef;
    readonly requestId: string;
    readonly origin: string;
}
type Action =
    | ({ action: 'issue'; offer: RoomEvent.Offer; digest: string; } & RoomEventActor)
    | ({ action: 'collect'; groupId: string; occurrence: number; } & RoomEventActor)
    | { action: 'redeem'; digest: string; sessionId: string; accessTokenDigest: string; };
export type CourtCommand = Base & Action;

export function decodeCourtCommand(value: unknown): CourtCommand {
    const row = requireRecord(value, 'Court exchange');
    const common = ['action', 'lobby', 'requestId', 'origin', 'sessionId'];
    requireString(row.origin, 'Origin');
    requireString(row.sessionId, 'Session');
    requireString(row.requestId, 'Request');
    const base = {
        lobby: decodeExactGroupRef(row.lobby, 'Lobby'),
        origin: row.origin,
        requestId: assertApiMutationRequestId(row.requestId),
        sessionId: row.sessionId
    };
    const action = row.action;
    if (action === 'collect') {
        requireExactKeys(row, [...common, 'principalId', 'groupId', 'occurrence'], 'Collection');
        requireString(row.principalId, 'Player');
        requireString(row.groupId, 'Court');
        requirePositiveInteger(row.occurrence, 'Occurrence');
        return { ...base, action, principalId: row.principalId, groupId: row.groupId, occurrence: row.occurrence };
    }
    if (!isGuestInvitationVerifier(row.digest)) {
        throw new TypeError('Invalid court code.');
    }
    if (action === 'issue') {
        requireExactKeys(row, [...common, 'principalId', 'offer', 'digest'], 'Launch');
        requireString(row.principalId, 'Player');
        return {
            ...base,
            action,
            principalId: row.principalId,
            digest: row.digest,
            offer: decodeEventOffer(decodeJsonWireValue(row.offer))
        };
    }
    if (action !== 'redeem') {
        throw new TypeError('Invalid court operation.');
    }
    requireExactKeys(row, [...common, 'digest', 'accessTokenDigest'], 'Redemption');
    requireString(row.accessTokenDigest, 'Credential verifier');
    return { ...base, action, digest: row.digest, accessTokenDigest: row.accessTokenDigest };
}
