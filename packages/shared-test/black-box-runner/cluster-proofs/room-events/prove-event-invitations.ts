import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { isTemporaryRoomAdmission, type TemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { NearbyProofOrigins } from './prove-nearby-rooms.ts';

export const invitationScope = { applicationId: 'pickup-event', workspaceId: 'nearby-proof' };
const base = '/api/state/apps/pickup-event/workspaces/nearby-proof';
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

export async function proveEventInvitations({ host, visitor, withdrawal }: NearbyProofOrigins) {
    const a = participant(await createRoom(host, false));
    const b = participant(await createRoom(visitor, false));
    const other = participant(await createRoom(withdrawal, false));
    const { room: lobby, access } = await createRoom(host, true);
    const pairingSecret = secret();
    const open = await a(host, { action: 'open', pairingSecret, lobby, organizerToken: access.accessToken });
    assert.equal(open.status, 'pairing');
    const { invitationId } = open;
    const offer = { action: 'offer', pairingSecret };
    assert.equal((await a(visitor, offer)).status, 'unavailable');
    assert.equal((await b(visitor, offer)).status, 'offered');
    assert.equal((await other(host, offer)).status, 'unavailable');
    assert.equal(await other(host, null), null);
    const offered = await a(withdrawal, null);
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
}
