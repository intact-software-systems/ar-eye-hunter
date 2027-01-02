import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import { isSameGroupRef } from '../api-type-utils.ts';
import {
    requireExactKeys,
    requireExactOptionalKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../exact-object-decoding.ts';
import type { GroupRef } from '../group-types.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import { isGuestInvitationVerifier } from '../room-guests/invitation.ts';
import type { RoomEvent } from './room-event.ts';

export interface CourtDestination {
    readonly lobby: GroupRef;
    readonly room: GroupRef;
    readonly courtId: string;
    readonly occurrence: number;
    readonly matchId: string;
    readonly activity: string;
    /** The fewest players a match may have, as the court's deployment names it. Without it the court needs every seat. */
    readonly minimumPlayers?: number;
    readonly returnUrl: string;
}

/** Only the host event stores the link between a claimed player and their destination identity. */
export interface CourtGrant {
    readonly principalId: string;
    readonly partyId: string;
    readonly offerRevision: number;
    readonly clientId: string;
    readonly issuerSessionId: string;
    readonly digest: string;
    readonly expiresAtEpochMs: number;
    readonly sessionId: string | null;
}

export interface CourtLaunch {
    readonly destination: CourtDestination;
    readonly grants: readonly CourtGrant[];
}

export function decodeCourtDestination(value: unknown): CourtDestination {
    const d = requireRecord(value, 'Court destination');
    requireExactOptionalKeys({
        value: d,
        required: ['lobby', 'room', 'courtId', 'occurrence', 'matchId', 'activity', 'returnUrl'],
        optional: ['minimumPlayers'],
        label: 'Court destination'
    });
    requirePositiveInteger(d.occurrence, 'Court occurrence');
    if (d.minimumPlayers !== undefined) {
        requirePositiveInteger(d.minimumPlayers, 'Court minimum');
    }
    requireString(d.returnUrl, 'Event return');
    return {
        ...(d.minimumPlayers !== undefined && { minimumPlayers: d.minimumPlayers }),
        lobby: decodeExactGroupRef(d.lobby, 'Event lobby'),
        room: decodeExactGroupRef(d.room, 'Destination room'),
        activity: assertValidRallarRouteId(d.activity),
        courtId: assertValidRallarRouteId(d.courtId),
        matchId: assertValidRallarRouteId(d.matchId),
        occurrence: d.occurrence,
        returnUrl: d.returnUrl
    };
}

function decodeGrant(value: unknown): CourtGrant {
    const g = requireRecord(value, 'Court player');
    requireExactKeys(g, [
        'principalId',
        'partyId',
        'offerRevision',
        'clientId',
        'issuerSessionId',
        'digest',
        'expiresAtEpochMs',
        'sessionId'
    ], 'Court player');
    requirePositiveInteger(g.offerRevision, 'Offer revision');
    requirePositiveInteger(g.expiresAtEpochMs, 'Exchange deadline');
    if (!isGuestInvitationVerifier(g.digest)) {
        throw new TypeError('Invalid exchange digest.');
    }
    return {
        principalId: assertValidRallarRouteId(g.principalId),
        partyId: assertValidRallarRouteId(g.partyId),
        offerRevision: g.offerRevision,
        clientId: assertValidRallarRouteId(g.clientId),
        issuerSessionId: assertValidRallarRouteId(g.issuerSessionId),
        digest: g.digest,
        expiresAtEpochMs: g.expiresAtEpochMs,
        sessionId: g.sessionId === null ? null : assertValidRallarRouteId(g.sessionId)
    };
}

export function decodeCourtLaunch(value: unknown): CourtLaunch {
    const launch = requireRecord(value, 'Court launch');
    requireExactKeys(launch, ['destination', 'grants'], 'Court launch');
    if (!Array.isArray(launch.grants)) {
        throw new TypeError('Missing grants.');
    }
    const grants = launch.grants.map(decodeGrant);
    if (
        new Set(grants.map((g) => g.principalId)).size !== grants.length ||
        new Set(grants.map((g) => g.clientId)).size !== grants.length
    ) {
        throw new TypeError('Duplicate court identity.');
    }
    return { destination: decodeCourtDestination(launch.destination), grants };
}

export function activeCourtLaunch(event: RoomEvent, destination: CourtDestination) {
    return event.destinations?.find(({ destination: d }) =>
        d.matchId === destination.matchId && d.occurrence === destination.occurrence &&
        d.activity === destination.activity && d.courtId === destination.courtId &&
        isSameGroupRef(d.room, destination.room) && isSameGroupRef(d.lobby, destination.lobby)
    );
}

export function retainCourtLaunches(event: RoomEvent): RoomEvent {
    if (!event.destinations) {
        return event;
    }
    const { destinations, ...rest } = event;
    const live: CourtLaunch[] = [];
    for (const launch of destinations) {
        const { destination: d, grants } = launch;
        const court = event.courts.find((c) =>
            c.groupId === d.courtId && c.occurrence === d.occurrence && c.activity === d.activity
        );
        if (event.closed || !court || !isSameGroupRef(d.lobby, event.lobby)) {
            continue;
        }
        const retained = grants.filter((g) =>
            court.seats.some((s) =>
                s.principalId === g.principalId && s.deadline === null &&
                s.partyId === g.partyId && s.offerRevision === g.offerRevision
            )
        );
        live.push(retained.length === grants.length ? launch : { ...launch, grants: retained });
    }
    if (!live.length) {
        return rest;
    }
    return live.length === destinations.length && live.every((launch, i) => launch === destinations[i])
        ? event
        : { ...rest, destinations: live };
}

export function assertCourtLaunches(event: RoomEvent) {
    if (
        retainCourtLaunches(event) !== event ||
        event.destinations &&
            new Set(event.destinations.map((launch) => launch.destination.courtId)).size !== event.destinations.length
    ) {
        throw new TypeError('Invalid destination allocation.');
    }
}
