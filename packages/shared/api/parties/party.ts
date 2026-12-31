import { requireEpoch, requireExactKeys, requireRecord, requireString } from '../exact-object-decoding.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import type { StateScope } from '../state-types.ts';

export interface PartyRef extends StateScope {
    readonly partyId: string;
}

export interface PartyMember {
    readonly principalId: string;
    readonly joinedAtEpochMs: number;
}

export interface PartyInvitation {
    readonly invitationId: string;
    readonly senderPrincipalId: string;
    readonly principalId: string;
    readonly createdAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}

export type PartyRosterIntent =
    | Readonly<{ action: 'create'; }>
    | Readonly<{ action: 'leave'; }>
    | Readonly<{ action: 'disband'; }>
    | Readonly<{ action: 'take-leadership'; }>
    | Readonly<{ action: 'invite'; principalId: string; invitationId: string; }>
    | Readonly<{ action: 'accept'; invitationId: string; }>
    | Readonly<{ action: 'decline'; invitationId: string; }>
    | Readonly<{ action: 'revoke'; invitationId: string; }>
    | Readonly<{ action: 'transfer'; principalId: string; }>;

export type PartyRefusal =
    | 'unauthorized'
    | 'already-in-party'
    | 'party-unavailable'
    | 'party-changed'
    | 'party-full'
    | 'invitation-capacity'
    | 'invitation-unavailable'
    | 'person-unavailable'
    | 'member-required'
    | 'leader-required'
    | 'leader-present'
    | 'member-away';

export interface PartyPolicy {
    readonly maxMembers: number;
    readonly maxInvitations: number;
    readonly invitationLifetimeMs: number;
}

export function decodePartyInvitationId(value: unknown): string {
    const identity = assertValidRallarRouteId(value, '$', 'Party invitation identity');
    if (identity.length > 128) {
        throw new TypeError('Party invitation identity is too long');
    }
    return identity;
}

export function decodePartyMember(value: unknown): PartyMember {
    const member = requireRecord(value, 'Party member');
    requireExactKeys(member, ['principalId', 'joinedAtEpochMs'], 'Party member');
    requireString(member.principalId, 'Party member principal');
    requireEpoch(member.joinedAtEpochMs, 'Party membership time');
    return { principalId: member.principalId, joinedAtEpochMs: member.joinedAtEpochMs };
}

export function decodePartyInvitation(value: unknown): PartyInvitation {
    const invitation = requireRecord(value, 'Party invitation');
    requireExactKeys(invitation, [
        'invitationId',
        'senderPrincipalId',
        'principalId',
        'createdAtEpochMs',
        'expiresAtEpochMs'
    ], 'Party invitation');
    const invitationId = decodePartyInvitationId(invitation.invitationId);
    requireString(invitation.senderPrincipalId, 'Party invitation sender');
    requireString(invitation.principalId, 'Party invitation recipient');
    requireEpoch(invitation.createdAtEpochMs, 'Party invitation creation');
    requireEpoch(invitation.expiresAtEpochMs, 'Party invitation expiry');
    if (invitation.expiresAtEpochMs <= invitation.createdAtEpochMs) {
        throw new TypeError('Party invitation lifetime is invalid');
    }
    return {
        invitationId,
        senderPrincipalId: invitation.senderPrincipalId,
        principalId: invitation.principalId,
        createdAtEpochMs: invitation.createdAtEpochMs,
        expiresAtEpochMs: invitation.expiresAtEpochMs
    };
}

export function decodePartyRef(value: unknown): PartyRef {
    const ref = requireRecord(value, 'Party reference');
    requireExactKeys(ref, ['applicationId', 'workspaceId', 'partyId'], 'Party reference');
    return {
        applicationId: assertValidRallarRouteId(ref.applicationId),
        workspaceId: assertValidRallarRouteId(ref.workspaceId),
        partyId: assertValidRallarRouteId(ref.partyId)
    };
}
