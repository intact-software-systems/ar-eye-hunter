import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import { requireEpoch, requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import {
    decodeEventDecision,
    decodeEventInvitationId,
    decodeEventSource,
    type EventInvitationDecision
} from '@shared/api/room-events/event-invitation.ts';
import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import {
    assertGuestTransport,
    type GroupGuestAdmission
} from '../../group-state/mutation/membership/group-guest-admission.ts';

export interface InvitationActor {
    readonly source: GroupRef | PartyRef;
    readonly principalId: string;
    readonly sessionId: string;
}

export interface InvitationSubmission extends InvitationActor {
    readonly requestId: string;
    readonly request:
        | EventInvitationDecision
        | {
            readonly action: 'open';
            readonly invitationId: string;
            readonly lobby: GroupRef;
            readonly organizerSessionId: string;
        }
        | {
            readonly action: 'invite';
            readonly invitationId: string;
            readonly lobby: GroupRef;
            readonly recipientId: string;
        }
        | { readonly action: 'offer'; readonly invitationId: string; }
        | {
            readonly action: 'claim';
            readonly invitationId: string;
            readonly lobby: GroupRef;
            readonly guest: GuestClaim | null;
        };
}

interface GuestClaim extends GroupGuestAdmission.Transport {
    readonly principalId: string;
    readonly displayName: string;
}

export interface InvitationCommand extends InvitationSubmission {
    readonly capturedAtEpochMs: number;
    readonly authority: string;
}

function decodeClaim(value: unknown): GuestClaim | null {
    if (value === null) {
        return null;
    }
    const guest = requireRecord(value, 'Claim');
    requireExactKeys(guest, ['principalId', 'displayName', 'sessionId', 'accessTokenDigest'], 'Claim');
    const { principalId, displayName, sessionId, accessTokenDigest } = guest;
    requireString(principalId, 'Guest');
    requireString(sessionId, 'Guest session');
    requireString(accessTokenDigest, 'Guest digest');
    assertGuestTransport({ sessionId, accessTokenDigest });
    if (!isRoomGuestDisplayName(displayName)) {
        throw new TypeError('Invalid display name.');
    }
    return { principalId, displayName, sessionId, accessTokenDigest };
}

function decodeIntent(input: unknown, source: GroupRef | PartyRef): InvitationSubmission['request'] {
    const body = requireRecord(input, 'Event invitation');
    const invitationId = decodeEventInvitationId(body.invitationId);
    const action = body.action;
    if (action === 'offer') {
        requireExactKeys(body, ['action', 'invitationId'], 'Party offer');
        return { action, invitationId };
    }
    if (action !== 'open' && action !== 'invite' && action !== 'claim') {
        return decodeEventDecision(body);
    }
    const lobby = decodeExactGroupRef(body.lobby, 'Lobby');
    if (!isSameGroupScope(source, lobby)) {
        throw new TypeError('Invitation outside workspace.');
    }
    if (action === 'open') {
        requireExactKeys(body, ['action', 'invitationId', 'lobby', 'organizerSessionId'], 'Pairing');
        requireString(body.organizerSessionId, 'Event organizer session');
        return { action, invitationId, lobby, organizerSessionId: body.organizerSessionId };
    }
    if (action === 'invite') {
        requireExactKeys(body, ['action', 'invitationId', 'lobby', 'recipientId'], 'Friend invitation');
        requireString(body.recipientId, 'Friend');
        return { action, invitationId, lobby, recipientId: body.recipientId };
    }
    requireExactKeys(body, ['action', 'invitationId', 'lobby', 'guest'], 'Claim');
    return { action, invitationId, lobby, guest: decodeClaim(body.guest) };
}

export function decodeInvitationCommand(input: unknown): InvitationCommand {
    const command = requireRecord(input, 'Event invitation');
    requireExactKeys(command, [
        'source',
        'principalId',
        'sessionId',
        'requestId',
        'request',
        'capturedAtEpochMs',
        'authority'
    ], 'Invitation command');
    const { principalId, sessionId, requestId, capturedAtEpochMs, authority } = command;
    requireString(principalId, 'Party member');
    requireString(sessionId, 'Party session');
    requireString(requestId, 'Request');
    requireEpoch(capturedAtEpochMs, 'Issued at');
    requireString(authority, 'Invitation authority');
    const source = decodeEventSource(command.source);
    return {
        source,
        principalId,
        sessionId,
        requestId: assertApiMutationRequestId(requestId),
        capturedAtEpochMs,
        authority,
        request: decodeIntent(command.request, source)
    };
}
