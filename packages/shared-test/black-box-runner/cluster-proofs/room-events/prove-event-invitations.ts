import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { decodeEventMatchSnapshot, type EventMatchRequest } from '@shared/api/matchmaking/event-match.ts';
import { decodeMatchmakingMutationResult } from '@shared/api/matchmaking/matchmaking-request.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeRoomEventView } from '@shared/api/room-events/decode-room-event-view.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import { isTemporaryRoomAdmission, type TemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';

import type { NearbyProofOrigins } from './prove-nearby-rooms.ts';
import { opposingPartyPolicy } from './prove-party-matchmaking.ts';

export const invitationScope = { applicationId: 'pickup-event', workspaceId: 'nearby-proof' };
const base = '/api/state/apps/pickup-event/workspaces/nearby-proof';
const activity = 'rotation';
export const eventMatchProofPolicy = JSON.stringify({
    game: opposingPartyPolicy,
    'pickup-event': {
        players: 2,
        searchTimeoutMs: 120000,
        confirmationTimeoutMs: 60000,
        maxSearching: 32,
        eventFormats: [{ activity, capacity: 16, courtCapacities: [2] }]
    }
});
const secret = () => randomBytes(32).toString('hex');

async function createRoom(origin: string, event: boolean): Promise<TemporaryRoomAdmission> {
    const url = base + (event ? '/guest-events' : '/temporary-rooms');
    const response = await fetch(origin + toApiMutationRequestPath(url, crypto.randomUUID()), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            guestSecret: secret(),
            invitationVerifier: secret(),
            displayName: event ? 'Game Night' : 'Local party',
            ...(event && { courtCapacities: [2] })
        })
    });
    assert.equal(response.status, 200, url);
    const value = await response.json();
    assert.ok(isTemporaryRoomAdmission(value));
    return value;
}

function participant({ room, access }: TemporaryRoomAdmission) {
    return async (origin: string, request: object | null, requestId = crypto.randomUUID()) => {
        const path = base + '/event-invitations';
        const response = await fetch(origin + (request ? toApiMutationRequestPath(path, requestId) : path + '/view'), {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: 'Bearer ' + access.accessToken,
                'x-client-id': access.clientId
            },
            body: JSON.stringify(request ? { source: room, request } : { source: room })
        });
        assert.equal(response.status, 200, path);
        assert.match(response.headers.get('cache-control') ?? '', /no-store/);
        return await response.json();
    };
}

function manager({ room, access }: TemporaryRoomAdmission) {
    const path = '/api/matchmaking/apps/pickup-event/workspaces/nearby-proof/gatherings/' + room.groupId;
    const headers = {
        'content-type': 'application/json',
        authorization: 'Bearer ' + access.accessToken,
        'x-client-id': access.clientId
    };
    async function view(origin: string) {
        const response = await fetch(origin + path, { headers });
        assert.equal(response.status, 200, path);
        assert.match(response.headers.get('cache-control') ?? '', /no-store/);
        return decodeEventMatchSnapshot(await response.json());
    }
    async function change(origin: string, request: EventMatchRequest, id = crypto.randomUUID()) {
        const response = await fetch(origin + toApiMutationRequestPath(path, id), {
            headers,
            method: 'POST',
            body: JSON.stringify(request)
        });
        assert.equal(response.status, 200, path);
        return decodeMatchmakingMutationResult(await response.json());
    }
    async function start(origin: string) {
        const { rosterRevision } = await view(origin);
        const request = { action: 'start-event', activity, rosterRevision, searchId: crypto.randomUUID() } as const;
        const id = crypto.randomUUID();
        const result = await change(origin, request, id);
        assert.equal(result.status, 'applied');
        return { request, id, result };
    }
    return { view, start, change };
}

async function proveEventSearch(
    origins: NearbyProofOrigins,
    left: TemporaryRoomAdmission,
    right: TemporaryRoomAdmission
) {
    const { host, visitor, withdrawal } = origins;
    const first = manager(left);
    const second = manager(right);
    const [a, b] = await Promise.all([first.start(host), second.start(visitor)]);
    const one = await first.view(withdrawal);
    const two = await second.view(host);
    assert.equal(one.status, 'proposed');
    assert.equal(two.status, 'proposed');
    assert.notEqual(one.host, two.host);
    assert.equal(one.opponentSize, 1);
    assert.equal(one.expiresAtEpochMs, two.expiresAtEpochMs);
    assert.deepEqual(await first.change(visitor, a.request, a.id), a.result);
    assert.equal(
        (await second.change(withdrawal, { action: 'cancel', searchId: b.request.searchId })).status,
        'applied'
    );
    assert.equal((await first.view(host)).status, 'idle');
    assert.equal((await second.view(visitor)).status, 'idle');
}

export async function proveEventInvitations({ host, visitor, withdrawal }: NearbyProofOrigins) {
    const left = await createRoom(host, false);
    const right = await createRoom(visitor, false);
    await proveEventSearch({ host, visitor, withdrawal }, left, right);
    const origins = { host, visitor, withdrawal };
    await provePrivateInvitation(origins, left, right);
    return proveHostedMatch(origins, left, right);
}

async function assertPairingBlocksSearch({ host, visitor }: NearbyProofOrigins, left: TemporaryRoomAdmission) {
    const sender = manager(left);
    const { rosterRevision } = await sender.view(visitor);
    const blocked = await sender.change(host, {
        action: 'start-event',
        activity,
        rosterRevision,
        searchId: crypto.randomUUID()
    });
    assert.equal(blocked.status, 'refused');
}

async function provePrivateInvitation(
    { host, visitor, withdrawal }: NearbyProofOrigins,
    left: TemporaryRoomAdmission,
    right: TemporaryRoomAdmission
) {
    const a = participant(left);
    const b = participant(right);
    const unrelated = await createRoom(withdrawal, false);
    const other = participant(unrelated);
    const receiver = manager(right);
    const opponent = manager(unrelated);
    const pending = await receiver.start(visitor);
    await opponent.start(host);
    assert.equal((await receiver.view(withdrawal)).status, 'proposed');
    const { room: lobby, access } = await createRoom(host, true);
    const pairingSecret = secret();
    const open = await a(host, { action: 'open', pairingSecret, lobby, organizerToken: access.accessToken });
    assert.equal(open.status, 'pairing');
    await assertPairingBlocksSearch({ host, visitor, withdrawal }, left);
    const { invitationId } = open;
    const offer = { action: 'offer', pairingSecret };
    assert.equal((await a(visitor, offer)).status, 'unavailable');
    assert.equal((await b(visitor, offer)).status, 'offered');
    assert.equal((await other(host, offer)).status, 'unavailable');
    assert.equal(await other(host, null), null);
    const offered = await a(withdrawal, null);
    assert.equal('matchedActivity' in offered, false);
    assert.ok(Number.isSafeInteger(offered.observedAtEpochMs) && offered.observedAtEpochMs < offered.expiresAtEpochMs);
    assert.equal(offered.matchingCode, (await b(host, null)).matchingCode);
    assert.ok(offered.matchingCode);
    const accept = { action: 'accept', invitationId };
    assert.equal((await b(host, accept)).status, 'unavailable');
    assert.equal(
        (await a(host, { action: 'confirm', invitationId, matchingCode: offered.matchingCode })).status,
        'pending'
    );
    const requestId = crypto.randomUUID();
    const accepted = await b(visitor, accept, requestId);
    assert.equal(accepted.status, 'accepted');
    assert.deepEqual(await b(withdrawal, accept, requestId), accepted);
    assert.equal((await a(host, null)).status, 'accepted');
    const claim = { action: 'claim', invitationId, lobby, guestSecret: secret(), displayName: 'Blue' };
    assert.equal((await a(host, claim)).status, 'unavailable');
    const entryId = crypto.randomUUID();
    const entered = await b(host, claim, entryId);
    assert.equal(entered.status, 'admitted');
    assert.ok(entered.access?.clientId);
    assert.equal((await b(visitor, claim, entryId)).access.clientId, entered.access.clientId);
    assert.equal((await b(visitor, { ...claim, guestSecret: secret() })).status, 'unavailable');
    assert.equal((await a(withdrawal, { action: 'revoke', invitationId })).status, 'revoked');
    assert.equal((await b(visitor, null)).status, 'revoked');
    assert.deepEqual(await receiver.change(host, pending.request, pending.id), pending.result);
    assert.equal((await receiver.view(visitor)).status, 'idle');
    assert.equal((await opponent.view(withdrawal)).status, 'idle');
}

async function proveHostedMatch(
    origins: NearbyProofOrigins,
    left: TemporaryRoomAdmission,
    right: TemporaryRoomAdmission
) {
    const { host, visitor, withdrawal } = origins;
    const first = manager(left);
    const second = manager(right);
    await first.start(host);
    await second.start(visitor);
    const proposal = await first.view(withdrawal);
    assert.equal(proposal.status, 'proposed');
    const sender = proposal.host ? left : right;
    const recipient = proposal.host ? right : left;
    const view = proposal.host ? proposal : await second.view(withdrawal);
    const match = { source: sender.room, searchId: view.searchId, expiresAtEpochMs: view.expiresAtEpochMs };
    const { created, invitationSecret } = await hostOnce(origins, { sender, recipient }, match);
    assert.equal((await first.view(withdrawal)).status, 'idle');
    assert.equal((await second.view(host)).status, 'idle');
    await proveRestrictedEntry(origins, created, invitationSecret);
    await proveVoluntaryEntry(origins, { sender, recipient }, created);
    return created;
}

interface SelectedParties {
    readonly sender: TemporaryRoomAdmission;
    readonly recipient: TemporaryRoomAdmission;
}

async function hostOnce(
    { host, visitor, withdrawal }: NearbyProofOrigins,
    { sender, recipient }: SelectedParties,
    match: {
        readonly source: TemporaryRoomAdmission['room'];
        readonly searchId: string | null;
        readonly expiresAtEpochMs: number | null;
    }
) {
    const invitationSecret = secret();
    const body = {
        guestSecret: secret(),
        invitationVerifier: await hashRoomInvitationSecret(invitationSecret),
        displayName: 'Game Night',
        capacity: 16,
        courtCapacities: [2],
        match
    };
    const requestId = crypto.randomUUID();
    const create = async (origin: string, id: string, request: object) => {
        const actor = sender.access;
        return fetch(origin + toApiMutationRequestPath(base + '/guest-events', id), {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: 'Bearer ' + actor.accessToken,
                'x-client-id': actor.clientId
            },
            body: JSON.stringify(request)
        });
    };
    for (const change of [{ capacity: 15 }, { courtCapacities: [1] }, { match: { ...match, searchId: 'stale' } }]) {
        const refused = await create(visitor, crypto.randomUUID(), { ...body, ...change });
        assert.ok([400, 403, 409].includes(refused.status), 'Refuse an incompatible or obsolete offer');
        await refused.body?.cancel();
    }
    const other = await create(host, crypto.randomUUID(), { ...body, match: { ...match, source: recipient.room } });
    assert.ok([400, 403, 409].includes(other.status));
    await other.body?.cancel();
    const [firstResult, secondResult] = await Promise.all([
        create(host, requestId, body),
        create(visitor, requestId, body)
    ]);
    assert.equal(firstResult.status, 200);
    const created = await firstResult.json();
    assert.ok(isTemporaryRoomAdmission(created));
    assert.equal(secondResult.status, 200);
    assert.deepEqual(await secondResult.json(), created);
    const replay = await create(withdrawal, requestId, body);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), created);
    const secondLobby = await create(visitor, crypto.randomUUID(), { ...body, guestSecret: secret() });
    assert.ok([400, 403, 409].includes(secondLobby.status), 'Match authorizes one event');
    await secondLobby.body?.cancel();
    return { created, invitationSecret };
}

async function proveVoluntaryEntry(
    { host, visitor, withdrawal }: NearbyProofOrigins,
    { sender, recipient }: SelectedParties,
    created: TemporaryRoomAdmission
) {
    const receiver = participant(recipient);
    const organizer = participant(sender);
    const pending = await receiver(visitor, null);
    assert.equal(pending.status, 'pending');
    assert.equal(pending.matchedActivity, activity);
    assert.equal(pending.matchingCode, null);
    assert.equal(pending.admitted, false);
    assert.equal((await organizer(host, null)).admitted, true);
    assert.deepEqual(pending.lobby, created.room);
    const { invitationId, lobby } = pending;
    const claim = { action: 'claim', invitationId, lobby, guestSecret: secret(), displayName: 'Blue' };
    assert.equal((await receiver(host, claim)).status, 'unavailable');
    assert.equal((await receiver(host, { action: 'accept', invitationId })).status, 'accepted');
    assert.equal((await receiver(visitor, null)).admitted, false);
    const id = crypto.randomUUID();
    const admitted = await receiver(visitor, claim, id);
    assert.equal(admitted.status, 'admitted');
    assert.equal((await receiver(withdrawal, claim, id)).access.clientId, admitted.access.clientId);
    assert.equal((await organizer(visitor, { action: 'revoke', invitationId })).status, 'revoked');
}

async function proveRestrictedEntry(
    origins: NearbyProofOrigins,
    created: TemporaryRoomAdmission,
    invitationSecret: string
) {
    const { room: lobby, access } = created;
    const path = base + '/groups/' + lobby.groupId;
    const response = await fetch(origins.withdrawal + path + '/event', {
        headers: { authorization: 'Bearer ' + access.accessToken, 'x-client-id': access.clientId }
    });
    assert.equal(response.status, 200);
    const event = decodeRoomEventView(await response.json());
    assert.equal(event.matchedActivity, activity);
    assert.equal(event.isOrganizer, true);
    const link = await fetch(origins.visitor + toApiMutationRequestPath(path + '/guests', crypto.randomUUID()), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ guestSecret: secret(), invitationSecret, displayName: 'Outsider' })
    });
    assert.ok(!link.ok, 'A valid generic link cannot grant a matched seat');
    await link.body?.cancel();
    const stranger = participant(await createRoom(origins.visitor, false));
    const opening = await stranger(origins.host, {
        action: 'open',
        pairingSecret: secret(),
        lobby,
        organizerToken: access.accessToken
    });
    assert.equal(opening.status, 'unavailable');
}
