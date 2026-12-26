import {
    requireExactOptionalKeys,
    requireOneOf,
    requirePositiveInteger,
    requireString,
    type RequireExactOptionalKeysInput
} from '../exact-object-decoding.ts';
import { DEPARTED_GROUP_MEMBER_STATUSES } from '../group-types.ts';
import { decodeMatchSide } from '../matchmaking/match-side.ts';
import { hasValidRoomGuestLease } from '../room-guests/invitation.ts';

const REQUIRED_MEMBER_KEYS = [
    'applicationId',
    'workspaceId',
    'groupId',
    'principalId',
    'role',
    'status',
    'joined',
    'updated',
    'left',
    'removed',
    'banned',
    'invitedByPrincipalId',
    'invitationExpiresAtEpochMs'
];

/** Storage and wire readers own their scope and audit stamp checks. Both read the same membership. */
export function assertGroupMemberFields(member: RequireExactOptionalKeysInput['value'], label: string): void {
    requireExactOptionalKeys({
        value: member,
        required: REQUIRED_MEMBER_KEYS,
        optional: ['guestLease', 'matchSide'],
        label
    });
    if (Object.hasOwn(member, 'guestLease') && !hasValidRoomGuestLease(member)) {
        throw new TypeError('Room guest lease is invalid.');
    }
    if (Object.hasOwn(member, 'matchSide')) {
        decodeMatchSide(member.matchSide);
    }
    requireString(member.principalId, `${label}.principalId`);
    requireOneOf(member.role, ['owner', 'admin', 'member', 'spectator'], `${label}.role`);
    requireOneOf(member.status, ['invited', 'pending', 'active', ...DEPARTED_GROUP_MEMBER_STATUSES], `${label}.status`);
    if (member.invitedByPrincipalId !== null) {
        requireString(member.invitedByPrincipalId, `${label}.invitedByPrincipalId`);
    }
    if (member.invitationExpiresAtEpochMs !== null) {
        requirePositiveInteger(member.invitationExpiresAtEpochMs, `${label}.invitationExpiresAtEpochMs`);
    }
    if ((member.status === 'invited' || member.status === 'pending') && member.joined !== null) {
        throw new TypeError(`${label} invited/pending member joined must be null`);
    }
    if (member.status === 'active' && member.joined === null) {
        throw new TypeError(`${label} active member joined is required`);
    }
    for (const terminal of DEPARTED_GROUP_MEMBER_STATUSES) {
        if ((terminal === member.status) !== (member[terminal] !== null)) {
            throw new TypeError(`${label} terminal lifecycle is invalid`);
        }
    }
}
