import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeEventRecoveryPolicy } from '@shared/api/room-events/event-organizer-recovery.ts';
import { isRoomGuestAccess, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { requestJson, requireRecord } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';

interface GuestHostScenario {
    readonly first: string;
    readonly second: string;
    readonly lobby: string;
    readonly invitationSecret: string;
    readonly host: RoomGuestAccess;
    readonly guest: RoomGuestAccess;
}

interface EventAction {
    readonly node: string;
    readonly actor: RoomGuestAccess;
    readonly body: object;
    readonly expectedStatus?: number | readonly number[];
}

/** Both contenders use real guest grants, two API nodes and the normal recovery grace. */
export async function proveGuestHostSuccession(
    { first, second, lobby, invitationSecret, host, guest }: GuestHostScenario
): Promise<void> {
    const event = lobby + '/event';
    const path = (value: string) => toApiMutationRequestPath(value, crypto.randomUUID());
    const headers = (actor: RoomGuestAccess) => ({
        authorization: 'Bearer ' + actor.accessToken,
        'x-client-id': actor.clientId
    });
    const action = ({ node, actor, body, expectedStatus = 200 }: EventAction) =>
        requestJson(node, path(event), { method: 'POST', headers: headers(actor), body, expectedStatus });
    const view = (node: string, actor: RoomGuestAccess) =>
        requestJson(node, event, { method: 'GET', headers: headers(actor) });
    const enter = async (node: string, room: string, actor: RoomGuestAccess) => {
        const generationId = crypto.randomUUID();
        await requestJson(node, path(room + '/sessions/' + actor.sessionId), {
            method: 'PUT',
            headers: headers(actor),
            body: {
                principalId: actor.clientId,
                generationId,
                connectionGenerationId: generationId,
                publicationKey: null
            }
        });
        return async () =>
            await requestJson(node, path(room + '/sessions/' + actor.sessionId + '/disconnect'), {
                method: 'POST',
                headers: headers(actor),
                body: { principalId: actor.clientId, generationId }
            });
    };
    const leaveHost = await enter(first, lobby, host);
    await action({
        node: second,
        actor: guest,
        body: { action: 'propose', partyId: 'guest-court', players: [guest.clientId] }
    });
    const { groupId, occurrence, offerRevision, partyId } = requireRecord(
        (await view(second, guest)).offer,
        'court offer'
    );
    const claimed = await action({
        node: second,
        actor: guest,
        body: {
            action: 'claim',
            groupId,
            occurrence,
            offerRevision,
            partyId,
            courtSecret: randomBytes(32).toString('hex')
        }
    });
    assert.ok(isRoomGuestAccess(claimed.access));
    const court = lobby.slice(0, lobby.lastIndexOf('/') + 1) + groupId;
    const disconnect = await enter(second, court, claimed.access);
    await action({ node: first, actor: host, body: { action: 'offer-handover', recipientId: guest.clientId } });
    const { offerId } = requireRecord((await view(second, claimed.access)).handover, 'handover');
    await leaveHost();
    await action({ node: second, actor: claimed.access, body: { action: 'accept-handover', offerId } });
    assert.equal((await view(first, host)).isOrganizer, false);
    assert.equal((await view(first, claimed.access)).isOrganizer, true);
    await action({ node: first, actor: host, body: { action: 'close' }, expectedStatus: [400, 403] });
    await disconnect();
    const other = await requestJson(first, path(lobby + '/guests'), {
        method: 'POST',
        body: { invitationSecret, guestSecret: randomBytes(32).toString('hex') }
    });
    assert.ok(isRoomGuestAccess(other));
    await delay(decodeEventRecoveryPolicy({}).graceMs + 25);
    await Promise.all([enter(first, lobby, host), enter(second, lobby, other)]);
    const claims = await Promise.all([view(first, host), view(second, other)]);
    assert.equal(typeof claims[0].recoveryClaim, 'string');
    assert.equal(claims[0].recoveryClaim, claims[1].recoveryClaim);
    const claim = { action: 'claim-organizer', lossId: claims[0].recoveryClaim };
    const results = await Promise.all([
        action({ node: first, actor: host, body: claim, expectedStatus: [200, 400, 403] }),
        action({ node: second, actor: other, body: claim, expectedStatus: [200, 400, 403] })
    ]);
    assert.equal(results.filter((result) => typeof result.revision === 'number').length, 1);
    const winner = typeof results[0].revision === 'number' ? host : other;
    for (const node of [first, second]) {
        assert.equal((await view(node, winner)).isOrganizer, true);
        assert.equal((await view(node, claimed.access)).isOrganizer, false);
        assert.deepEqual((await view(node, claimed.access)).offer, {
            groupId,
            occurrence,
            offerRevision,
            partyId,
            deadline: null
        });
    }
    await action({ node: second, actor: claimed.access, body: { action: 'close' }, expectedStatus: [400, 403] });
}
