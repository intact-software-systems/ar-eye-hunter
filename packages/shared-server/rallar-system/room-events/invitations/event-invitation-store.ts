import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import {
    decodeEventInvitationId,
    decodeEventSource,
    invitationStates
} from '@shared/api/room-events/event-invitation.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import {
    groupStateChildStorageKeySuffix,
    groupStateScopeStorageKey
} from '../../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';

export const GUEST_INVITATION_LIFETIME_MS = 900_000;

export interface EventInvitationRecord {
    readonly invitationId: string;
    readonly requestId: string;
    readonly sender: GroupRef | PartyRef;
    readonly recipient: GroupRef | PartyRef | null;
    readonly senderRevision: string;
    readonly recipientRevision: string | null;
    readonly organizerSessionId: string;
    readonly lobby: GroupRef;
    readonly eventRevision: string;
    readonly expiresAtEpochMs: number;
    readonly status: typeof invitationStates[number];
    /** One irreversible binding per consenting member, independent of the current lobby occupancy. */
    readonly claims: readonly string[];
}

export interface InvitationSlot {
    readonly namespace: string;
    readonly key: string;
    readonly entry: RuntimeStateEntry | undefined;
    readonly invitationId: string | null;
}

export function isInvitationClosed(record: EventInvitationRecord): boolean {
    return record.status === 'revoked' || record.status === 'declined';
}

export function sameSource(left: GroupRef | PartyRef, right: GroupRef | PartyRef) {
    return computeSha256CanonicalJson(left) === computeSha256CanonicalJson(right);
}

export async function readInvitationSlot(
    runtime: Pick<RuntimeStateRepositoryLike, 'findEntry'>,
    source: GroupRef | PartyRef
): Promise<InvitationSlot> {
    const namespace = 'room-events:current-invitation';
    const key = groupStateScopeStorageKey(source) +
        groupStateChildStorageKeySuffix('source', computeSha256CanonicalJson(source));
    const entry = await runtime.findEntry(namespace, key);
    if (entry && entry.key !== key) {
        throw new TypeError('Invalid invitation slot.');
    }
    return { namespace, key, entry, invitationId: entry ? decodeEventInvitationId(entry.value) : null };
}

export function invitationKey(scope: StateScope, id: string) {
    return {
        namespace: 'room-events:invitation',
        key: groupStateScopeStorageKey(scope) + groupStateChildStorageKeySuffix('invite', id)
    };
}

export async function readEventInvitation(
    runtime: Pick<RuntimeStateRepositoryLike, 'findEntry'>,
    scope: StateScope,
    id: string
): Promise<RuntimeStateEntryValue<EventInvitationRecord> | null> {
    const { namespace, key } = invitationKey(scope, id);
    const entry = await runtime.findEntry(namespace, key);
    if (!entry) {
        return null;
    }
    const value = decodeInvitationRecord(JSON.parse(entry.value));
    if (
        entry.key !== key || value.invitationId !== id || entry.expireAtTimestamp !== value.expiresAtEpochMs ||
        !isSameGroupScope(value.lobby, scope)
    ) {
        throw new TypeError('Stored invitation differs from its scope or expiry.');
    }
    return { entry, value };
}

const invitationFields = [
    'invitationId',
    'requestId',
    'sender',
    'recipient',
    'senderRevision',
    'recipientRevision',
    'organizerSessionId',
    'lobby',
    'eventRevision',
    'expiresAtEpochMs',
    'status',
    'claims'
] as const satisfies readonly (keyof EventInvitationRecord)[];

export function decodeInvitationRecord(input: unknown): EventInvitationRecord {
    const record = requireRecord(input, 'Invitation');
    requireExactKeys(record, invitationFields, 'Invitation');
    const {
        requestId,
        senderRevision,
        recipientRevision,
        organizerSessionId,
        eventRevision,
        expiresAtEpochMs,
        claims
    } = record;
    const invitationId = decodeEventInvitationId(record.invitationId);
    const sender = decodeEventSource(record.sender);
    const recipient = record.recipient === null ? null : decodeEventSource(record.recipient);
    const lobby = decodeExactGroupRef(record.lobby, 'Destination');
    const status = requireOneOf(record.status, invitationStates, 'Invitation state');
    requireString(requestId, 'Request');
    requireString(senderRevision, 'Sending roster');
    if (recipientRevision !== null) {
        requireString(recipientRevision, 'Receiving roster');
    }
    requireString(organizerSessionId, 'Sharing session');
    requireString(eventRevision, 'Event term');
    requireEpoch(expiresAtEpochMs, 'Deadline');
    if (
        !isSameGroupScope(sender, lobby) || (recipient === null) !== (recipientRevision === null) ||
        (!recipient && status !== 'pairing' && status !== 'revoked') ||
        (recipient &&
            (!isSameGroupScope(recipient, lobby) || sameSource(recipient, sender) || status === 'pairing' ||
                ('partyId' in sender) !== ('partyId' in recipient))) ||
        !Array.isArray(claims) || new Set(claims).size !== claims.length
    ) {
        throw new TypeError('Invalid invitation participants.');
    }
    return {
        invitationId,
        requestId,
        sender,
        recipient,
        senderRevision,
        recipientRevision,
        organizerSessionId,
        lobby,
        eventRevision,
        expiresAtEpochMs,
        status,
        claims: claims.map(decodeEventInvitationId)
    };
}
