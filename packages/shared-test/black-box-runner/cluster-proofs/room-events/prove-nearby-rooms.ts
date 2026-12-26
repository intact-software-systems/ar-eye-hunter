import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeNearbyRoomResult, type NearbyRoomRequest } from '@shared/api/nearby/nearby-room.ts';
import { isTemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';

export interface NearbyProofOrigins {
    readonly host: string;
    readonly visitor: string;
    readonly withdrawal: string;
}

const scope = { applicationId: 'pickup-event', workspaceId: 'nearby-proof' };
const base = '/api/state/apps/' + scope.applicationId + '/workspaces/' + scope.workspaceId;
const firstHouse = { 'x-forwarded-for': '192.0.2.12' };

export function nearbyProofEnvironment(): string {
    return JSON.stringify({
        scopes: [scope],
        policy: {
            mode: 'trusted-proxy',
            trustedProxyAddresses: ['127.0.0.1', '::1'],
            secret: randomBytes(32).toString('hex')
        }
    });
}

export async function proveNearbyRooms(origins: NearbyProofOrigins): Promise<void> {
    const response = await fetch(origins.host + toApiMutationRequestPath(base + '/guest-events', crypto.randomUUID()), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            guestSecret: randomBytes(32).toString('hex'),
            invitationVerifier: randomBytes(32).toString('hex'),
            courtCapacities: [2]
        })
    });
    assert.equal(response.status, 200);
    const admission = await response.json();
    assert.ok(isTemporaryRoomAdmission(admission));
    const { access, room } = admission;
    const path = base + '/groups/' + room.groupId;
    const headers = {
        ...firstHouse,
        'content-type': 'application/json',
        authorization: 'Bearer ' + access.accessToken,
        'x-client-id': access.clientId
    };
    const generationId = crypto.randomUUID();
    const presence = await fetch(
        origins.host + toApiMutationRequestPath(path + '/sessions/' + access.sessionId, crypto.randomUUID()),
        {
            method: 'PUT',
            headers,
            body: JSON.stringify({
                principalId: access.clientId,
                generationId,
                connectionGenerationId: generationId,
                publicationKey: null
            })
        }
    );
    await presence.body?.cancel();
    assert.equal(presence.status, 200);
    await proveAdvertisement(origins, path, headers);
}

async function proveAdvertisement(origins: NearbyProofOrigins, path: string, headers: Record<string, string>) {
    const publish = async (origin: string, body: NearbyRoomRequest, requestId: string) => {
        const result = await fetch(origin + toApiMutationRequestPath(path + '/nearby', requestId), {
            method: 'POST',
            headers,
            body: JSON.stringify(body)
        });
        assert.equal(result.status, 200);
        return decodeNearbyRoomResult(await result.json());
    };
    const requestId = crypto.randomUUID();
    const request = { action: 'advertise', label: 'Blue table' } as const;
    const active = await publish(origins.host, request, requestId);
    assert.ok(active.status === 'active');
    assert.deepEqual(await publish(origins.visitor, request, requestId), active);
    const search = async (headers: Record<string, string>) => {
        const response = await fetch(origins.visitor + base + '/nearby', { headers });
        assert.equal(response.status, 200);
        assert.match(response.headers.get('cache-control') ?? '', /no-store/);
        const directory = await response.json();
        assert.deepEqual(Object.keys(directory).sort(), ['observedAtEpochMs', 'rooms']);
        assert.ok(Number.isSafeInteger(directory.observedAtEpochMs));
        return directory.rooms;
    };
    assert.deepEqual(await search(firstHouse), [{
        handle: active.handle,
        label: request.label,
        expiresAtEpochMs: active.expiresAtEpochMs,
        available: true
    }]);
    assert.deepEqual(await search({ 'x-forwarded-for': '192.0.2.13' }), []);
    assert.deepEqual(await search({}), []);
    assert.deepEqual(
        await publish(origins.withdrawal, { action: 'stop', handle: active.handle }, crypto.randomUUID()),
        { status: 'stopped' }
    );
    assert.deepEqual(await search(firstHouse), []);
    assert.deepEqual(await publish(origins.host, { action: 'renew', handle: active.handle }, crypto.randomUUID()), {
        status: 'unavailable'
    });
}
