import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { createGuestTransferCode } from '@shared/api/room-guests/guest-transfer-code.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import { API_CREATE_WS_PATH } from '@shared/websocket/to-api-ws-url.ts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { requestJson, requireRecord, type ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { CLUSTER_PROOF_TIMEOUT_MS, PlainClusterProofSocket, waitForProofCondition } from '../cluster-proof-socket.mts';

export async function proveEventGuestTransfers(
    owner: ProofSession,
    second: string,
    holdExpiryDatabase?: string
): Promise<void> {
    const first = owner.apiBaseUrl;
    const workspaceId = crypto.randomUUID();
    const groups = '/api/state/apps/event-qualification/workspaces/' + workspaceId + '/groups';
    const lobby = groups + '/pickup';
    const event = lobby + '/event';
    const path = (resource: string) => toApiMutationRequestPath(resource, crypto.randomUUID());
    await requestJson(first, path(groups), {
        method: 'POST',
        session: owner,
        expectedStatus: 201,
        body: {
            groupId: 'pickup',
            kind: 'room',
            joinMode: 'invite-only',
            displayName: 'Transfer',
            createdByPrincipalId: owner.clientId,
            maxMembers: 2
        }
    });
    const invitationSecret = randomBytes(32).toString('hex');
    await requestJson(first, path(lobby), {
        method: 'PUT',
        session: owner,
        body: { guestInvitationVerifier: await hashRoomInvitationSecret(invitationSecret) }
    });
    const host = (body: object) => requestJson(first, path(event), { method: 'POST', session: owner, body });
    await host({
        action: 'create',
        courts: [{ groupId: 'court', capacity: 1 }],
        closesAt: Date.now() + 180_000,
        claimWindowMs: holdExpiryDatabase ? 5000 : 60_000
    });
    const oldSecret = randomBytes(32).toString('hex');
    const original = await requestJson(first, path(lobby + '/guests'), {
        method: 'POST',
        body: { invitationSecret, guestSecret: oldSecret }
    });
    assert.ok(typeof original.clientId === 'string' && typeof original.accessToken === 'string');
    const previous = { 'x-client-id': original.clientId, authorization: 'Bearer ' + original.accessToken };
    const ticket = await requestJson(first, path('/api/auth/ws-ticket'), { method: 'POST', headers: previous });
    assert.ok(typeof ticket.ticket === 'string' && typeof original.sessionId === 'string');
    const socket = await PlainClusterProofSocket.open({
        wsBaseUrl: first.replace(/^http/, 'ws'),
        createWsPath: API_CREATE_WS_PATH,
        sessionId: original.sessionId,
        ticket: ticket.ticket,
        scope: { applicationId: 'event-qualification', workspaceId }
    }, {
        label: 'original guest',
        closeReason: 'event-guest-transfer-proof-complete',
        timeoutMs: CLUSTER_PROOF_TIMEOUT_MS,
        now: () => Date.now()
    });
    await host({ action: 'propose', partyId: 'occupied', players: [owner.clientId] });
    await requestJson(first, path(event), {
        method: 'POST',
        headers: previous,
        body: { action: 'propose', partyId: 'visitor', players: [original.clientId] }
    });
    assert.deepEqual((await requestJson(second, event, { method: 'GET', headers: previous })).queue, {
        id: 'visitor',
        players: [original.clientId]
    });
    const code = createGuestTransferCode();
    const guest = event + '/guest';
    const transfer = (origin: string, body: object, { requestId = crypto.randomUUID(), expectedStatus = 200 }: {
        requestId?: string;
        expectedStatus?: number | readonly number[];
    } = {}) =>
        requestJson(origin, toApiMutationRequestPath(guest, requestId), { method: 'POST', body, expectedStatus });
    await transfer(first, { action: 'issue-transfer', guestSecret: oldSecret, transferCode: code });
    await transfer(second, { action: 'redeem-transfer', guestSecret: oldSecret, transferCode: code }, {
        expectedStatus: [400, 403]
    });
    await host({ action: 'release', groupId: 'court', occurrence: 1, requeue: false });
    const offered = requireRecord(
        (await requestJson(first, event, { method: 'GET', headers: previous })).offer,
        'original offer'
    );
    assert.ok(typeof offered.deadline === 'number');
    const newSecret = randomBytes(32).toString('hex');
    const redeem = { action: 'redeem-transfer', guestSecret: newSecret, transferCode: code };
    const requestId = crypto.randomUUID();
    if (holdExpiryDatabase) {
        const sql = postgres(holdExpiryDatabase, { max: 1 });
        try {
            await sql.begin(async (tx) => {
                const wakes =
                    await tx`select ri_resource_id from resource_inbox where ri_topic_id = 'room-event.deadline'
                    and (ri_resource::jsonb->'payload'->>'resource')::jsonb->'lobby'->>'workspaceId' = ${workspaceId}
                    and (ri_resource::jsonb->'payload'->>'resource')::jsonb->>'kind' = 'allocation' for update nowait`;
                assert.ok(
                    wakes.length && Date.now() < Number(offered.deadline),
                    'Hold allocation wakes before the offer expires'
                );
                await new Promise((resolve) =>
                    setTimeout(resolve, Math.max(0, Number(offered.deadline) - Date.now()) + 30)
                );
                const roster = await requestJson(first, event + '/organizer', { method: 'GET', session: owner });
                assert.ok(Array.isArray(roster.courts));
                const court = requireRecord(roster.courts[0], 'unsettled court');
                assert.ok(Array.isArray(court.seats));
                assert.equal(requireRecord(court.seats[0], 'stored seat').principalId, original.clientId);
                await transfer(second, redeem, { requestId });
            });
        }
        finally {
            await sql.end();
        }
    }
    else {
        await transfer(second, redeem, { requestId });
    }
    const accepted = await transfer(first, redeem, { requestId });
    const grant = requireRecord(accepted.access, 'new lobby access');
    assert.ok(typeof grant.clientId === 'string' && typeof grant.accessToken === 'string');
    const next = { 'x-client-id': grant.clientId, authorization: 'Bearer ' + grant.accessToken };
    for (const origin of [first, second]) {
        const view = await requestJson(origin, event, { method: 'GET', headers: next });
        assert.deepEqual(holdExpiryDatabase ? view.lastExpiredOffer : view.offer, offered);
        if (holdExpiryDatabase) {
            assert.equal(view.offer, null);
        }
        assert.deepEqual(
            await requestJson(origin, guest + '/status', { method: 'POST', body: { guestSecret: oldSecret } }),
            { transferred: true }
        );
        await requestJson(origin, event, { method: 'GET', headers: previous, expectedStatus: 403 });
    }
    await waitForProofCondition(() => socket.closeCodes.length > 0, 'original socket revoked');
    assert.deepEqual(socket.closeCodes, [1008]);
    if (holdExpiryDatabase) {
        await host({ action: 'remove', targetId: original.clientId });
        assert.deepEqual(
            await requestJson(second, guest + '/status', { method: 'POST', body: { guestSecret: oldSecret } }),
            { transferred: false }
        );
        const replacement = createGuestTransferCode();
        await transfer(second, { action: 'issue-transfer', guestSecret: newSecret, transferCode: replacement });
        await transfer(first, { action: 'redeem-transfer', guestSecret: oldSecret, transferCode: replacement }, {
            expectedStatus: [400, 403]
        });
        assert.deepEqual(
            (await requestJson(second, event, { method: 'GET', headers: next })).lastExpiredOffer,
            offered
        );
        return;
    }
    // Each former holder is still known to the lobby. A new valid code can return the same assignment.
    for (const [from, to] of [[newSecret, oldSecret], [oldSecret, newSecret]] as const) {
        const returnCode = createGuestTransferCode();
        await transfer(first, { action: 'issue-transfer', guestSecret: from, transferCode: returnCode });
        await transfer(second, { action: 'redeem-transfer', guestSecret: to, transferCode: returnCode });
        const current = to === oldSecret ? previous : next;
        assert.deepEqual((await requestJson(first, event, { method: 'GET', headers: current })).offer, offered);
    }
    const nextCode = createGuestTransferCode();
    await transfer(second, { action: 'issue-transfer', guestSecret: newSecret, transferCode: nextCode });
    const { groupId, occurrence, offerRevision, partyId } = offered;
    const claim = {
        action: 'claim',
        groupId,
        occurrence,
        offerRevision,
        partyId,
        courtSecret: randomBytes(32).toString('hex')
    };
    const [play, moved] = await Promise.all([
        requestJson(first, path(event), {
            method: 'POST',
            headers: next,
            body: claim,
            expectedStatus: [200, 400, 403]
        }),
        transfer(second, { action: 'redeem-transfer', guestSecret: oldSecret, transferCode: nextCode }, {
            expectedStatus: [200, 400, 403]
        })
    ]);
    assert.equal(Number('revision' in play) + Number('revision' in moved), 1);
    if ('revision' in play) {
        assert.equal(
            requireRecord((await requestJson(second, event, { method: 'GET', headers: next })).offer, 'playing')
                .deadline,
            null
        );
    }
    else {
        assert.deepEqual((await requestJson(first, event, { method: 'GET', headers: previous })).offer, offered);
    }
}
