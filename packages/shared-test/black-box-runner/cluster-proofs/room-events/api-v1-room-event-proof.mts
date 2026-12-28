import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
    ApiV1RtcTopologyProofApi,
    requestJson,
    requireRecord,
    type ProofJsonObject,
    type ProofPrincipal,
    type ProofSession,
    type RequestOptions
} from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { runManagedClusterProof, type ManagedClusterProof } from '../run-managed-cluster-proof.mts';
import { proveEventGuestTransfers } from './prove-event-guest-transfers.mts';
import { proveEventOrganizerRecovery } from './prove-event-organizer-recovery.mts';
import { nearbyProofEnvironment, proveNearbyRooms } from './prove-nearby-rooms.ts';
import { proveOpposingParties } from './prove-party-matchmaking.ts';
import { proveScheduledGuestReservations } from './prove-scheduled-guest-reservations.mts';
import { proveGuestEventCreation } from './prove-temporary-room-creation.mts';
import { proveWeeklySessionSeries } from './prove-weekly-session-series.mts';

interface Guest {
    readonly id: string;
    readonly headers: Record<string, string>;
}

interface PickupNight {
    readonly first: string;
    readonly second: string;
    readonly groups: string;
    readonly lobby: string;
    readonly event: string;
    readonly organizerView: string;
    readonly adminHeaders: Record<string, string>;
    readonly missedPlayer: Guest;
    readonly westPlayer: Guest;
    readonly nextPlayer: Guest;
    command(
        origin: string,
        headers: Record<string, string>,
        request: { body: object; id?: string; expectedStatus?: RequestOptions['expectedStatus']; }
    ): Promise<ProofJsonObject>;
    view(origin: string, headers: Record<string, string>): Promise<ProofJsonObject>;
}

interface CourtOffers {
    readonly east: ProofJsonObject;
    readonly west: ProofJsonObject;
    readonly grant: ProofJsonObject;
    readonly courtHeaders: Record<string, string>;
}

async function runEventNight({ plans, controls, databaseUrl }: ManagedClusterProof.ScenarioInput): Promise<void> {
    const [worker, first, second] = plans;
    assert.ok(worker && first && second);
    await proveNearbyRooms({ host: first.baseUrl, visitor: second.baseUrl, withdrawal: worker.baseUrl });
    await proveOpposingParties({
        request(path, options) {
            const node = options.method === 'POST' ? first : options.method === 'PUT' ? second : worker;
            return fetch(node.baseUrl + path, options);
        }
    });
    await proveGuestEventCreation(first.baseUrl, second.baseUrl);
    const users = new ApiV1RtcTopologyProofApi({
        admin: { username: 'admin', password: 'admin' },
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' }
    });

    function login(principal: ProofPrincipal, label: string, apiBaseUrl: string) {
        return users.login({ principal, label, apiBaseUrl, wsBaseUrl: apiBaseUrl.replace(/^http/, 'ws') });
    }

    const organizer = await login('admin', 'organizer', first.baseUrl);
    const player = await login('alice', 'registered player', second.baseUrl);
    await proveEventGuestTransfers(organizer, second.baseUrl);
    await proveEventGuestTransfers(organizer, second.baseUrl, databaseUrl);
    await proveScheduledGuestReservations(organizer, player);
    await proveWeeklySessionSeries(organizer, player);
    const groups = await createPickupLobby(organizer);
    const successor = await login('bob', 'recipient', second.baseUrl);
    await proveEventOrganizerRecovery(organizer, successor);

    const night = await startPickupNight(organizer, successor, groups);
    const offers = await proveInitialOffers(night);
    await controls.stop(worker.port, 'crash');
    assert.ok(typeof offers.east.deadline === 'number' && offers.east.deadline > Date.now());
    await delay(Math.max(0, offers.east.deadline - Date.now() + 1));
    await controls.restart(worker.port, { ...worker, logPath: worker.logPath + '.event-restart' });
    const replacement = await proveReplacement(night, offers.east);
    await proveWestRelease(night, offers);
    await proveEastRemoval(night, offers.east, replacement);
    await proveHandover(night, organizer, successor);
}

async function createPickupLobby(organizer: ProofSession) {
    const groups = '/api/state/apps/event-qualification/workspaces/' + crypto.randomUUID() + '/groups';
    await requestJson(organizer.apiBaseUrl, toApiMutationRequestPath(groups, crypto.randomUUID()), {
        method: 'POST',
        session: organizer,
        expectedStatus: 201,
        body: {
            groupId: 'pickup',
            kind: 'room',
            joinMode: 'invite-only',
            displayName: 'Pickup',
            createdByPrincipalId: organizer.clientId,
            maxMembers: 10
        }
    });

    return groups;
}

function authHeaders({ clientId, accessToken }: Pick<ProofSession, 'clientId' | 'accessToken'>) {
    return { authorization: 'Bearer ' + accessToken, 'x-client-id': clientId };
}

async function prepareInvitations(lobby: string, organizer: ProofSession, successor: ProofSession) {
    await requestJson(
        organizer.apiBaseUrl,
        toApiMutationRequestPath(lobby + '/invites/' + successor.clientId, crypto.randomUUID()),
        {
            method: 'POST',
            session: organizer,
            body: {}
        }
    );
    await requestJson(successor.apiBaseUrl, toApiMutationRequestPath(lobby + '/invites/accept', crypto.randomUUID()), {
        method: 'POST',
        session: successor,
        body: {}
    });
    const secret = randomBytes(32).toString('hex');
    await requestJson(organizer.apiBaseUrl, toApiMutationRequestPath(lobby, crypto.randomUUID()), {
        method: 'PUT',
        session: organizer,
        body: { guestInvitationVerifier: await hashRoomInvitationSecret(secret) }
    });

    return secret;
}

async function startPickupNight(
    organizer: ProofSession,
    successor: ProofSession,
    groups: string
): Promise<PickupNight> {
    const first = organizer.apiBaseUrl;
    const second = successor.apiBaseUrl;
    const lobby = groups + '/pickup';
    const secret = await prepareInvitations(lobby, organizer, successor);
    const event = lobby + '/event';

    const adminHeaders = authHeaders(organizer);
    const { command, view } = await createCourts(first, event, adminHeaders);
    const players = await Promise.all(Array.from({ length: 3 }, () => joinPickup(first, lobby, secret)));
    for (const origin of [first, second]) {
        const capability = await requestJson(origin, '/api/room-event-alerts/public-key', { method: 'GET' });
        assert.deepEqual(capability, { publicKey: null });
    }

    const [missedPlayer, westPlayer, nextPlayer] = players;
    assert.ok(missedPlayer && westPlayer && nextPlayer);
    return {
        first,
        second,
        groups,
        lobby,
        event,
        organizerView: event + '/organizer',
        adminHeaders,
        missedPlayer,
        westPlayer,
        nextPlayer,
        command,
        view
    };
}

async function createCourts(
    first: string,
    event: string,
    adminHeaders: Record<string, string>
): Promise<Pick<PickupNight, 'command' | 'view'>> {
    const command: PickupNight['command'] = (origin, headers, { body, id, expectedStatus }) =>
        requestJson(origin, toApiMutationRequestPath(event, id ?? crypto.randomUUID()), {
            method: 'POST',
            headers,
            body,
            expectedStatus
        });
    const view: PickupNight['view'] = (origin, headers) => requestJson(origin, event, { method: 'GET', headers });
    await command(first, adminHeaders, {
        body: {
            action: 'create',
            courts: [{ groupId: 'east', capacity: 1 }, { groupId: 'west', capacity: 1 }],
            closesAt: Date.now() + 300000,
            claimWindowMs: 12000
        }
    });

    return { command, view };
}

async function joinPickup(first: string, lobby: string, invitationSecret: string): Promise<Guest> {
    const seat = await requestJson(first, toApiMutationRequestPath(lobby + '/guests', crypto.randomUUID()), {
        method: 'POST',
        body: { invitationSecret, guestSecret: randomBytes(32).toString('hex') }
    });
    const { clientId, accessToken } = seat;
    assert.ok(typeof clientId === 'string' && typeof accessToken === 'string');
    return { id: clientId, headers: authHeaders({ clientId, accessToken }) };
}

function claimCourt(night: PickupNight, player: Guest, offer: ProofJsonObject) {
    const { groupId, occurrence, offerRevision, partyId } = offer;
    return night.command(night.second, player.headers, {
        body: {
            action: 'claim',
            groupId,
            occurrence,
            offerRevision,
            partyId,
            courtSecret: randomBytes(32).toString('hex')
        }
    });
}

async function proveInitialOffers(night: PickupNight): Promise<CourtOffers> {
    const { first, second, groups, adminHeaders, organizerView, command, view, missedPlayer, westPlayer, nextPlayer } =
        night;
    const players = [missedPlayer, westPlayer, nextPlayer];
    for (const [i, player] of players.entries()) {
        await command(second, player.headers, {
            body: { action: 'propose', partyId: 'party-' + i, players: [player.id] }
        });
    }
    const east = requireRecord((await view(first, missedPlayer.headers)).offer, 'east offer');
    const west = requireRecord((await view(second, westPlayer.headers)).offer, 'west offer');
    assert.equal(Object.hasOwn(await view(first, missedPlayer.headers), 'alerts'), false);
    assert.equal(east.groupId, 'east');
    assert.equal(west.groupId, 'west');

    const claimed = await claimCourt(night, westPlayer, west);
    const overview = await requestJson(first, organizerView, { method: 'GET', headers: adminHeaders });
    assert.ok(Array.isArray(overview.queue) && Array.isArray(overview.courts));
    assert.deepEqual(overview.queue, [{ id: 'party-2', players: [nextPlayer.id] }]);
    const westView = overview.courts.map((row) => requireRecord(row, 'organizer court')).find((row) =>
        row.groupId === 'west'
    );
    assert.ok(westView && Array.isArray(westView.seats));
    assert.deepEqual(westView.seats.map((row) => requireRecord(row, 'court seat').deadline), [null]);
    await requestJson(second, organizerView, { method: 'GET', headers: missedPlayer.headers, expectedStatus: 403 });
    const grant = requireRecord(claimed.access, 'west court access');
    assert.equal(grant.clientId, westPlayer.id);
    assert.ok(typeof grant.accessToken === 'string');

    const courtHeaders = authHeaders({ clientId: westPlayer.id, accessToken: grant.accessToken });
    await requestJson(first, groups + '/west', { method: 'GET', headers: courtHeaders });
    await requestJson(second, groups + '/east', { method: 'GET', headers: courtHeaders, expectedStatus: 403 });

    return { east, west, grant, courtHeaders };
}

async function proveReplacement(night: PickupNight, east: ProofJsonObject) {
    const { first, second, command, view, missedPlayer, westPlayer, nextPlayer } = night;
    const timeout = AbortSignal.timeout(30000);
    let replacement;
    do {
        timeout.throwIfAborted();
        replacement = (await view(second, nextPlayer.headers)).offer;
        if (!replacement) {
            await delay(75);
        }
    }
    while (!replacement);
    const replacementOffer = requireRecord(replacement, 'replacement offer');
    assert.equal(replacementOffer.groupId, 'east');
    assert.equal(replacementOffer.occurrence, Number(east.occurrence) + 1);

    await claimCourt(night, nextPlayer, replacementOffer);
    for (const origin of [first, second]) {
        const missed = await view(origin, missedPlayer.headers);
        assert.equal(missed.offer, null);
        assert.deepEqual(missed.lastExpiredOffer, east);
        assert.equal((await view(origin, westPlayer.headers)).lastExpiredOffer, null);
        const successor = await view(origin, nextPlayer.headers);
        assert.equal(successor.lastExpiredOffer, null);
        assert.deepEqual(successor.offer, { ...replacementOffer, deadline: null });
    }
    await command(first, missedPlayer.headers, {
        body: { action: 'propose', partyId: 'back-after-expiry', players: [missedPlayer.id] }
    });
    for (const origin of [first, second]) {
        const requeued = await view(origin, missedPlayer.headers);
        assert.equal(requeued.lastExpiredOffer, null);
        assert.ok(requeued.queue);
        assert.deepEqual((await view(origin, nextPlayer.headers)).offer, { ...replacementOffer, deadline: null });
    }
    assert.equal(requireRecord((await view(first, westPlayer.headers)).offer, 'retained west seat').deadline, null);

    return replacementOffer;
}

interface RoomSession {
    readonly sessionId: string;
    readonly principalId: string;
    readonly headers: Record<string, string>;
}

async function connectSession(origin: string, room: string, { sessionId, principalId, headers }: RoomSession) {
    const generationId = crypto.randomUUID();
    await requestJson(origin, toApiMutationRequestPath(room + '/sessions/' + sessionId, crypto.randomUUID()), {
        method: 'PUT',
        headers,
        body: { principalId, generationId, connectionGenerationId: generationId, publicationKey: null }
    });
}

async function proveWestRelease(night: PickupNight, offers: CourtOffers) {
    const { first, second, groups, adminHeaders, command, view, westPlayer } = night;
    const { west, grant, courtHeaders } = offers;
    const release = { action: 'release', groupId: 'west', occurrence: west.occurrence, requeue: false };
    const requestId = crypto.randomUUID();
    assert.ok(typeof grant.sessionId === 'string');
    const westCourt = groups + '/west';
    await connectSession(second, westCourt, {
        sessionId: grant.sessionId,
        principalId: westPlayer.id,
        headers: courtHeaders
    });
    await requestJson(first, toApiMutationRequestPath(westCourt + '/director/appoint', crypto.randomUUID()), {
        method: 'POST',
        headers: adminHeaders,
        body: {
            succession: {
                operation: 'appoint',
                expectedDirectorEpoch: 0,
                targetPrincipalId: westPlayer.id,
                targetSessionId: grant.sessionId
            }
        }
    });
    await command(first, courtHeaders, { body: release, id: requestId });
    assert.equal((await view(second, westPlayer.headers)).offer, null);
    await requestJson(first, groups + '/west', { method: 'GET', headers: courtHeaders, expectedStatus: 403 });
}

async function proveEastRemoval(night: PickupNight, east: ProofJsonObject, replacementOffer: ProofJsonObject) {
    const { first, second, adminHeaders, event, command, view, nextPlayer } = night;
    await command(second, adminHeaders, { body: { action: 'remove', targetId: nextPlayer.id } });
    await requestJson(first, event, { method: 'GET', headers: nextPlayer.headers, expectedStatus: 403 });

    const eastRelease = { action: 'release', groupId: 'east', occurrence: east.occurrence, requeue: false };
    await command(second, adminHeaders, { body: eastRelease, expectedStatus: 400 });
    const current = (await view(first, adminHeaders)).courts;
    assert.ok(Array.isArray(current));
    const eastCourt = current.map((court) => requireRecord(court, 'Court')).find((court) => court.groupId === 'east');
    assert.ok(eastCourt);
    assert.equal(eastCourt.occurrence, Number(replacementOffer.occurrence) + 1);
    const nextRelease = { ...eastRelease, occurrence: eastCourt.occurrence };
    const releaseId = crypto.randomUUID();
    const [firstAck, secondAck] = await Promise.all(
        [first, second].map((origin) => command(origin, adminHeaders, { body: nextRelease, id: releaseId }))
    );
    assert.deepEqual(firstAck, secondAck);
}

async function offerHandover(night: PickupNight, successor: ProofSession, successorHeaders: Record<string, string>) {
    const { first, second, adminHeaders, command, view, missedPlayer } = night;
    await command(first, adminHeaders, { body: { action: 'offer-handover', recipientId: successor.clientId } });
    const pending = requireRecord((await view(second, successorHeaders)).handover, 'recipient offer');
    assert.equal((await view(second, missedPlayer.headers)).handover, null);
    return pending;
}

async function proveHandover(night: PickupNight, organizer: ProofSession, successor: ProofSession) {
    const { first, second, lobby, organizerView, command, view } = night;
    const successorHeaders = authHeaders(successor);
    await connectSession(second, lobby, {
        sessionId: successor.sessionId,
        principalId: successor.clientId,
        headers: successorHeaders
    });
    const beforeTransfer = await requestJson(first, organizerView, { method: 'GET', session: organizer });
    const expired = await offerHandover(night, successor, successorHeaders);
    assert.ok(typeof expired.expiresAt === 'number' && expired.expiresAt - Date.now() <= 5000);

    await delay(Math.max(0, expired.expiresAt - Date.now() + 1));
    await command(second, successorHeaders, {
        body: { action: 'accept-handover', offerId: expired.offerId },
        expectedStatus: [400, 403]
    });
    for (const origin of [first, second]) {
        assert.equal((await view(origin, successorHeaders)).handover, null);
        assert.equal(
            (await requestJson(origin, organizerView, { method: 'GET', session: organizer })).organizerId,
            organizer.clientId
        );
    }

    const replay = await raceHandover(night, successor, successorHeaders);
    for (const origin of [first, second]) {
        const snapshot = await requestJson(origin, organizerView, { session: successor, method: 'GET' });
        assert.equal(snapshot.revision, replay.revision);
        assert.equal(snapshot.organizerId, successor.clientId);
        assert.deepEqual(snapshot.courts, beforeTransfer.courts);
        await requestJson(origin, organizerView, { session: organizer, method: 'GET', expectedStatus: 403 });
    }
    await command(first, successorHeaders, { body: { action: 'close' } });
}

async function raceHandover(
    night: PickupNight,
    successor: ProofSession,
    successorHeaders: Record<string, string>
) {
    const { first, second, command, adminHeaders } = night;
    let offerId = (await offerHandover(night, successor, successorHeaders)).offerId;
    let acceptanceId = crypto.randomUUID();
    const [cancel, accept] = await Promise.all([
        command(first, adminHeaders, { body: { action: 'cancel-handover', offerId }, expectedStatus: [200, 400, 403] }),
        command(second, successorHeaders, {
            body: { action: 'accept-handover', offerId },
            id: acceptanceId,
            expectedStatus: [200, 400, 403]
        })
    ]);
    assert.equal(Number(typeof cancel.revision === 'number') + Number(typeof accept.revision === 'number'), 1);
    if (typeof cancel.revision === 'number') {
        offerId = (await offerHandover(night, successor, successorHeaders)).offerId;
        acceptanceId = crypto.randomUUID();
        await command(second, successorHeaders, { body: { action: 'accept-handover', offerId }, id: acceptanceId });
    }

    return command(first, successorHeaders, { body: { action: 'accept-handover', offerId }, id: acceptanceId });
}

if (import.meta.main) {
    const artifacts = await runManagedClusterProof({
        applicationNamePrefix: 'room-event',
        environmentOverrides: {
            ...nearbyProofEnvironment(),
            RALLAR_EVENT_HANDOVER_WINDOW_MS: '5000'
        },
        runScenario: runEventNight
    });
    console.log('Two courts, independent guest access, overdue worker restart and removal passed.', artifacts);
}
