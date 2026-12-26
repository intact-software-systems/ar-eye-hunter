import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import type { PlainJsonRecord } from '../../repository/compare-plain-json.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireNullableEpoch,
    requireOneOf,
    requireRecord,
    requireString
} from '../exact-object-decoding.ts';
import type { GroupRef } from '../group-types.ts';
import { decodeMatchSide } from '../matchmaking/match-side.ts';
import { decodePartyRef } from '../parties/party-request.ts';
import type { PartyRef } from '../parties/party.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import {
    isGuestInvitationVerifier,
    isRoomGuestAccess,
    type RoomGuestAccess
} from '../room-guests/invitation.ts';
import type { RoomEvent } from './room-event.ts';

export const invitationStates = ['pairing', 'offered', 'pending', 'accepted', 'declined', 'revoked'] as const;

export interface EventInvitationView {
    /** Present only when the hosts authorized this activity through matchmaking. */
    readonly matchedActivity?: string;
    readonly invitationId: string;
    readonly status: typeof invitationStates[number];
    readonly side: 'sender' | 'recipient';
    readonly leader: boolean;
    readonly counterpart: string | null;
    readonly matchingCode: string | null;
    readonly lobby: GroupRef;
    readonly title: string;
    readonly available: number | null;
    readonly placesNeeded: number;
    readonly observedAtEpochMs: number;
    readonly expiresAtEpochMs: number;
    readonly admitted: boolean;
}

export type EventInvitationDecision =
    | { readonly action: 'confirm'; readonly invitationId: string; readonly matchingCode: string; }
    | { readonly action: 'accept' | 'decline' | 'revoke'; readonly invitationId: string; };

export type EventInvitationRequest =
    | EventInvitationDecision
    | {
        readonly action: 'open';
        readonly lobby: GroupRef;
        readonly pairingSecret: string;
        readonly organizerToken: string;
    }
    | { readonly action: 'offer'; readonly pairingSecret: string; }
    | { readonly action: 'invite'; readonly lobby: GroupRef; readonly recipientId: string; }
    | {
        readonly action: 'claim';
        readonly lobby: GroupRef;
        readonly invitationId: string;
        readonly guestSecret: string | null;
        readonly displayName: string | null;
    };

export interface EventInvitationResult {
    readonly status: typeof invitationStates[number] | 'admitted' | 'unavailable' | 'full';
    readonly invitationId: string;
}

export function decodeEventSource(input: unknown): GroupRef | PartyRef {
    const source = requireRecord(input, 'Invitation source');
    return 'partyId' in source ? decodePartyRef(source) : decodeExactGroupRef(source, 'Source room');
}

export function decodeEventInvitationId(input: unknown): string {
    if (!isGuestInvitationVerifier(input)) {
        throw new TypeError('Invalid invitation identity.');
    }
    return input;
}

/** The private binding survives replacement invitations until the event ends. */
export function decodeGuestClaims(
    event: PlainJsonRecord
): Pick<RoomEvent, 'guestClaims' | 'opposingInvitationId' | 'matchedActivity'> {
    const { guestClaims, opposingInvitationId, matchedActivity, guestHosted, organizerId } = event;
    if (opposingInvitationId === undefined && matchedActivity !== undefined) {
        throw new TypeError('A matched activity requires an opposing invitation.');
    }
    if (guestClaims === undefined && opposingInvitationId === undefined) {
        return {};
    }
    if (!guestHosted || !Array.isArray(guestClaims) || !guestClaims.length) {
        throw new TypeError('Inconsistent event guest claims.');
    }
    const opposing = opposingInvitationId !== undefined;
    const fields = opposing ? ['claim', 'principalId', 'matchSide'] : ['claim', 'principalId'];
    const claims = guestClaims.map((entry) => {
        const row = requireRecord(entry, 'Event guest claim');
        requireExactKeys(row, fields, 'Event guest claim');
        return {
            claim: decodeEventInvitationId(row.claim),
            principalId: assertValidRallarRouteId(row.principalId),
            ...(opposing && { matchSide: decodeMatchSide(row.matchSide) })
        };
    });
    if (new Set(claims.map((row) => row.claim)).size !== claims.length) {
        throw new TypeError('Duplicate event guest claim.');
    }
    if (!opposing) {
        return { guestClaims: claims };
    }
    const principals = new Set(claims.map((row) => row.principalId));
    if (principals.size !== claims.length || !claims.some((row) => row.principalId === organizerId)) {
        throw new TypeError('An opposing event requires one side per guest including the organizer.');
    }
    return {
        guestClaims: claims,
        opposingInvitationId: decodeEventInvitationId(opposingInvitationId),
        matchedActivity: assertValidRallarRouteId(matchedActivity)
    };
}

export function decodeEventDecision(input: unknown): EventInvitationDecision {
    const body = requireRecord(input, 'Invitation decision');
    const action = requireOneOf(body.action, ['confirm', 'accept', 'decline', 'revoke'], 'Decision');
    const invitationId = decodeEventInvitationId(body.invitationId);
    if (action === 'confirm') {
        requireExactKeys(body, ['action', 'invitationId', 'matchingCode'], 'Confirmation');
        requireString(body.matchingCode, 'Matching code');
        return { action, invitationId, matchingCode: body.matchingCode };
    }
    requireExactKeys(body, ['action', 'invitationId'], 'Decision');
    return { action, invitationId };
}

export function decodeEventInvitationResult(input: unknown): EventInvitationResult {
    const body = requireRecord(input, 'Invitation outcome');
    requireExactKeys(body, ['status', 'invitationId'], 'Invitation outcome');
    const status = requireOneOf(
        body.status,
        [...invitationStates, 'admitted', 'full', 'unavailable'],
        'Invitation outcome'
    );
    return { status, invitationId: decodeEventInvitationId(body.invitationId) };
}

export function decodeEventClaim(input: unknown): { result: EventInvitationResult; access: RoomGuestAccess | null; } {
    const body = requireRecord(input, 'Event claim');
    if (!('access' in body)) {
        return { result: decodeEventInvitationResult(body), access: null };
    }
    const { access, ...value } = body;
    const result = decodeEventInvitationResult(value);
    if (result.status !== 'admitted' || !isRoomGuestAccess(access)) {
        throw new TypeError('Invalid guest admission.');
    }
    return { result, access };
}

const invitationViewFields = [
    'invitationId',
    'status',
    'side',
    'leader',
    'counterpart',
    'matchingCode',
    'lobby',
    'title',
    'available',
    'placesNeeded',
    'observedAtEpochMs',
    'expiresAtEpochMs',
    'admitted'
] satisfies readonly (keyof EventInvitationView)[];

export function decodeEventInvitationView(input: unknown): EventInvitationView | null {
    if (input === null) {
        return null;
    }
    const { matchedActivity, ...view } = requireRecord(input, 'Invitation');
    requireExactKeys(view, invitationViewFields, 'Invitation');
    const { leader, counterpart, matchingCode, title, available, placesNeeded, admitted } = view;
    const { observedAtEpochMs, expiresAtEpochMs } = view;
    if (typeof leader !== 'boolean' || typeof admitted !== 'boolean') {
        throw new TypeError('Invalid invitation permissions.');
    }
    if (counterpart !== null) {
        requireString(counterpart, 'Party name');
    }
    if (matchingCode !== null) {
        requireString(matchingCode, 'Matching code');
    }
    requireString(title, 'Event title');
    requireNullableEpoch(available, 'Available places');
    requireEpoch(placesNeeded, 'Places needed');
    requireEpoch(observedAtEpochMs, 'Invitation observation');
    requireEpoch(expiresAtEpochMs, 'Invitation expiry');
    if (expiresAtEpochMs <= observedAtEpochMs) {
        throw new TypeError('Invitation already expired at observation.');
    }
    return {
        invitationId: decodeEventInvitationId(view.invitationId),
        ...(matchedActivity !== undefined && { matchedActivity: assertValidRallarRouteId(matchedActivity) }),
        status: requireOneOf(view.status, invitationStates, 'Invitation status'),
        side: requireOneOf(view.side, ['sender', 'recipient'], 'Side'),
        leader,
        counterpart,
        matchingCode,
        lobby: decodeExactGroupRef(view.lobby, 'Destination'),
        title,
        available,
        placesNeeded,
        observedAtEpochMs,
        expiresAtEpochMs,
        admitted
    };
}
