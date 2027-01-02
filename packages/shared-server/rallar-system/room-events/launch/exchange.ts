import type { CourtDestination, CourtGrant, CourtLaunch } from '@shared/api/room-events/court-destination.ts';
import { playerOffer } from '@shared/api/room-events/room-event-courts.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import type { CourtDestinationPolicy } from '@shared/api/room-guests/court-destination-policy.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import type { RoomEventActor } from '../room-event-command.ts';

interface Exchange {
    readonly origin: string;
    readonly digest: string;
    readonly sessionId: string;
}
interface Issue extends Exchange, RoomEventActor {
    readonly offer: RoomEvent.Offer;
}

export function destinationFor(
    event: RoomEvent,
    policy: CourtDestinationPolicy,
    { groupId: courtId, occurrence }: Pick<RoomEvent.Court, 'groupId' | 'occurrence'>
): CourtDestination {
    const lobby = event.lobby;
    const activity = policy.activity;
    const matchId = computeSha256CanonicalJson({
        lobby,
        courtId,
        occurrence,
        activity,
        destination: policy.destination
    });
    const room = { ...policy.destination, groupId: 'match-' + matchId };
    const url = new URL(policy.returnUrl);
    url.hash = 'returnCourt=' + encodeURIComponent(lobby.groupId);
    return {
        ...(policy.minimumPlayers !== undefined && { minimumPlayers: policy.minimumPlayers }),
        lobby,
        room,
        courtId,
        occurrence,
        activity,
        matchId,
        returnUrl: url.href
    };
}

function save(event: RoomEvent, launch: CourtLaunch, grant: CourtGrant) {
    const other = (event.destinations ?? []).filter((d) => d.destination.courtId !== launch.destination.courtId);
    const grants = [...launch.grants.filter((g) => g.principalId !== grant.principalId), grant];
    return {
        ...event,
        destinations: [...other, { destination: launch.destination, grants }],
        revision: event.revision + 1
    };
}

interface LaunchInput<T> {
    readonly event: RoomEvent;
    readonly policy: CourtDestinationPolicy;
    readonly input: T;
    readonly now: number;
}
function canLaunch(event: RoomEvent, policy: CourtDestinationPolicy, offer: RoomEvent.Offer) {
    const court = event.courts.find((candidate) => candidate.groupId === offer.groupId);
    return court?.activity === policy.activity && court.capacity === policy.capacity;
}

export function issueLaunch({ event, policy, input, now }: LaunchInput<Issue>): RoomEvent {
    const { offer, principalId, digest, origin } = input;
    if (
        event.closed || event.closesAt <= now || origin !== new URL(policy.returnUrl).origin ||
        offer.deadline !== null || !jsonEquals(playerOffer(event, principalId), offer) ||
        !canLaunch(event, policy, offer)
    ) {
        throw new TypeError('A current claim for this game is required.');
    }
    const destination = destinationFor(event, policy, offer);
    const launch = event.destinations?.find((l) => l.destination.courtId === offer.groupId) ??
        { destination, grants: [] };
    if (
        !jsonEquals(launch.destination, destination) ||
        event.destinations?.some((l) => l.grants.some((g) => g.digest === digest))
    ) {
        throw new TypeError('Invalid destination or repeated code.');
    }
    const sessionId = launch.grants.find((g) => g.principalId === principalId)?.sessionId ?? null;
    return save(event, launch, {
        principalId,
        digest,
        sessionId,
        issuerSessionId: input.sessionId,
        partyId: offer.partyId,
        offerRevision: offer.offerRevision,
        expiresAtEpochMs: Math.min(now + 90000, event.closesAt),
        clientId: 'guest-' + computeSha256CanonicalJson({ match: destination.matchId, principalId })
    });
}

interface IssuedGrant {
    readonly launch: CourtLaunch;
    readonly grant: CourtGrant;
}

export function readGrant(event: RoomEvent, digest: string): IssuedGrant {
    const launch = event.destinations?.find((l) => l.grants.some((g) => g.digest === digest));
    const grant = launch?.grants.find((g) => g.digest === digest);
    if (!launch || !grant) {
        throw new TypeError('Court exchange is unavailable.');
    }
    return { launch, grant };
}

export function redeemLaunch({ event, policy, input, now }: LaunchInput<Exchange>): RoomEvent {
    const { launch, grant } = readGrant(event, input.digest);
    const { destination: d } = launch;
    const offer = {
        groupId: d.courtId,
        occurrence: d.occurrence,
        partyId: grant.partyId,
        offerRevision: grant.offerRevision,
        deadline: null
    };
    if (
        event.closed || event.closesAt <= now || grant.expiresAtEpochMs <= now ||
        input.origin !== new URL(policy.launchUrl).origin ||
        !canLaunch(event, policy, offer) || !jsonEquals(destinationFor(event, policy, offer), d) ||
        !jsonEquals(playerOffer(event, grant.principalId), offer) ||
        (grant.sessionId !== null && grant.sessionId !== input.sessionId)
    ) {
        throw new TypeError('Court exchange is unavailable.');
    }
    return grant.sessionId ? event : save(event, launch, { ...grant, sessionId: input.sessionId });
}
