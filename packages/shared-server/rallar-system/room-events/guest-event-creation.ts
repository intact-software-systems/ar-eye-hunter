import {
    requireExactKeys,
    requireExactOptionalKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { decodeEventCourts } from '@shared/api/room-events/decode-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import {
    assertTemporaryGroupCreation,
    toTemporaryGroupCreationCommand,
    type TemporaryGroupCreation
} from '../group-state/mutation/membership/temporary-group-creation.ts';

/** Only the guest-hosting ingress derives these scoped identities and transport verifiers. */
export interface GuestEventCreation extends TemporaryGroupCreation {
    readonly courts: readonly RoomEvent.CourtSetup[];
}

export function decodeGuestEventCreation(value: unknown): GuestEventCreation {
    const row = requireRecord(value, 'Guest event creation');
    requireExactOptionalKeys({
        value: row,
        required: [
            'roomRef',
            'principalId',
            'requestId',
            'capacity',
            'lifetimeMs',
            'emptyReturnWindowMs',
            'invitationVerifier',
            'guestTransport',
            'courts'
        ],
        optional: ['displayName'],
        label: 'Guest event creation'
    });
    requireString(row.requestId, 'Guest creation request');
    requireString(row.principalId, 'Guest host');
    requireString(row.invitationVerifier, 'Guest invitation verifier');
    if (row.displayName !== undefined) {
        requireString(row.displayName, 'Guest event name');
    }
    requirePositiveInteger(row.capacity, 'Guest event capacity');
    requirePositiveInteger(row.lifetimeMs, 'Guest event lifetime');
    requirePositiveInteger(row.emptyReturnWindowMs, 'Guest event return window');
    const transport = requireRecord(row.guestTransport, 'Guest host transport');
    requireExactKeys(transport, ['sessionId', 'accessTokenDigest'], 'Guest host transport');
    requireString(transport.sessionId, 'Host session');
    requireString(transport.accessTokenDigest, 'Host token digest');
    const creation = {
        roomRef: decodeExactGroupRef(row.roomRef, 'Guest event lobby'),
        requestId: row.requestId,
        principalId: row.principalId,
        capacity: Number(row.capacity),
        lifetimeMs: Number(row.lifetimeMs),
        emptyReturnWindowMs: Number(row.emptyReturnWindowMs),
        invitationVerifier: row.invitationVerifier,
        guestTransport: { sessionId: transport.sessionId, accessTokenDigest: transport.accessTokenDigest },
        courts: decodeEventCourts(row.courts),
        ...(row.displayName !== undefined && { displayName: row.displayName })
    };
    assertTemporaryGroupCreation(toTemporaryGroupCreationCommand(creation));
    return creation;
}
