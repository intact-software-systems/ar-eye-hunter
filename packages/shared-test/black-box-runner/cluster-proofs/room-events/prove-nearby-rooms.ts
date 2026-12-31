import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { eventMatchProofPolicy, invitationScope, proveEventInvitations } from './prove-event-invitations.ts';

import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodeNearbyAdmissionResult,
    decodeNearbyAdmissionStatus,
    decodeNearbyApplicants
} from '@shared/api/nearby/nearby-admission.ts';
import { decodeNearbyRoomResult, type NearbyRoomRequest } from '@shared/api/nearby/nearby-room.ts';
import { isTemporaryRoomAdmission, type TemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';

export interface NearbyProofOrigins {
    readonly host: string;
    readonly visitor: string;
    readonly withdrawal: string;
}

const scope = invitationScope;
const base = '/api/state/apps/' + scope.applicationId + '/workspaces/' + scope.workspaceId;
const firstHouse = { 'x-forwarded-for': '192.0.2.12' };

export function nearbyProofEnvironment() {
    return {
        RALLAR_MATCHMAKING_POLICIES_BY_APPLICATION_JSON: eventMatchProofPolicy,
        RALLAR_STATE_STRICT_READ_AUTH: 'true',
        RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            [scope.applicationId]: { workspaceId: scope.workspaceId }
        }),
        RALLAR_EVENT_INVITATION_SCOPES_JSON: JSON.stringify([scope]),
        RALLAR_NEARBY_JSON: JSON.stringify({
            scopes: [scope],
            policy: {
                mode: 'trusted-proxy',
                trustedProxyAddresses: ['127.0.0.1', '::1'],
                secret: randomBytes(32).toString('hex')
            }
        })
    };
}

export async function proveNearbyRooms(origins: NearbyProofOrigins): Promise<void> {
    const outside = '/api/state/apps/' + scope.applicationId + '/workspaces/other/temporary-rooms';
    const denied = await fetch(origins.host + toApiMutationRequestPath(outside, crypto.randomUUID()), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            guestSecret: randomBytes(32).toString('hex'),
            invitationVerifier: randomBytes(32).toString('hex')
        })
    });
    assert.equal(denied.status, 403);
    await denied.body?.cancel();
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
    await proveAdvertisement(origins, admission, true);
    const matched = await proveEventInvitations(origins);
    await proveAdvertisement(origins, matched, false);
}

async function connectHost(origins: NearbyProofOrigins, admission: TemporaryRoomAdmission) {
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

    return { path, headers };
}

async function proveAdvertisement(origins: NearbyProofOrigins, admission: TemporaryRoomAdmission, allowed: boolean) {
    const { path, headers } = await connectHost(origins, admission);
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
    if (!allowed) {
        assert.equal(active.status, 'unavailable');
        return;
    }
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
    const recover = await proveNearbyAdmission({ origins, path, headers, handle: active.handle });
    assert.deepEqual(
        await publish(origins.withdrawal, { action: 'stop', handle: active.handle }, crypto.randomUUID()),
        { status: 'stopped' }
    );
    assert.deepEqual(await search(firstHouse), []);
    await recover();
    assert.deepEqual(await publish(origins.host, { action: 'renew', handle: active.handle }, crypto.randomUUID()), {
        status: 'unavailable'
    });
}

interface AdvertisedRoom {
    readonly origins: NearbyProofOrigins;
    readonly path: string;
    readonly headers: Record<string, string>;
    readonly handle: string;
}

interface AdmissionAttempt {
    readonly body: object;
    readonly requestId: string;
}

async function proveNearbyAdmission({ origins, path, headers, handle }: AdvertisedRoom) {
    const guestSecret = randomBytes(32).toString('hex');
    const guest = { ...firstHouse, 'content-type': 'application/json' };
    const post = async (url: string, body: object, auth: Record<string, string>) => {
        const response = await fetch(url, { method: 'POST', headers: auth, body: JSON.stringify(body) });
        assert.equal(response.status, 200, url);
        return await response.json();
    };
    const selected = await post(origins.visitor + base + '/nearby/resolve', { handle }, guest);
    assert.equal(base + '/groups/' + selected.roomRef.groupId, path);
    assert.equal(selected.kind, 'event');
    const submit = async (origin: string, { body, requestId }: AdmissionAttempt, auth: Record<string, string>) =>
        decodeNearbyAdmissionResult(
            await post(origin + toApiMutationRequestPath(path + '/nearby/admissions', requestId), body, auth)
        );
    const ask = {
        body: { action: 'request', guestSecret, handle, displayName: 'Raven' },
        requestId: crypto.randomUUID()
    };
    const pending = await submit(origins.visitor, ask, guest);
    assert.ok(pending.status === 'pending');
    const { application } = pending;
    assert.deepEqual(await submit(origins.withdrawal, ask, guest), pending);
    const status = async (proof: string) =>
        decodeNearbyAdmissionStatus(
            await post(origins.withdrawal + path + '/nearby/status', { guestSecret: proof, application }, {
                'content-type': 'application/json'
            })
        );
    assert.deepEqual(await status(guestSecret), { status: 'pending' });
    assert.deepEqual(await status(randomBytes(32).toString('hex')), { status: 'unavailable' });
    const read = await fetch(origins.host + path + '/nearby/applicants', { headers });
    assert.equal(read.status, 200);
    assert.deepEqual(decodeNearbyApplicants(await read.json()), [{ application, displayName: 'Raven' }]);
    const approve = { body: { action: 'approve', application }, requestId: crypto.randomUUID() };
    assert.deepEqual(await submit(origins.host, approve, headers), { status: 'approved' });
    assert.deepEqual(await submit(origins.visitor, approve, headers), { status: 'approved' });
    // A browser that lost its first response still has the original request ID and room proof.
    const noNetwork = { 'content-type': 'application/json' };
    assert.deepEqual(await submit(origins.withdrawal, ask, noNetwork), pending);
    const fresh = { ...ask, requestId: crypto.randomUUID() };
    assert.deepEqual(await submit(origins.withdrawal, fresh, noNetwork), { status: 'unavailable' });
    const stranger = { ...ask, body: { ...ask.body, guestSecret: randomBytes(32).toString('hex') } };
    assert.deepEqual(await submit(origins.withdrawal, stranger, noNetwork), { status: 'unavailable' });
    const granted = await status(guestSecret);
    assert.ok(granted.status === 'admitted');
    const late = await proveWithdrawal({ origins, headers, guest, guestSecret, stranger, submit });
    return async () => {
        const recovered = await status(guestSecret);
        assert.ok(recovered.status === 'admitted' && recovered.access.accessToken === granted.access.accessToken);
        const invalidated = {
            body: { action: 'approve', application: late.application },
            requestId: crypto.randomUUID()
        };
        assert.deepEqual(await submit(origins.host, invalidated, headers), { status: 'unavailable' });
    };
}

interface Withdrawal {
    readonly origins: NearbyProofOrigins;
    readonly headers: Record<string, string>;
    readonly guest: Record<string, string>;
    readonly guestSecret: string;
    readonly stranger: AdmissionAttempt & { readonly body: { readonly guestSecret: string; }; };
    submit(
        origin: string,
        attempt: AdmissionAttempt,
        auth: Record<string, string>
    ): Promise<ReturnType<typeof decodeNearbyAdmissionResult>>;
}

async function proveWithdrawal({ origins, headers, guest, guestSecret, stranger, submit }: Withdrawal) {
    const noNetwork = { 'content-type': 'application/json' };
    const waiting = await submit(origins.visitor, stranger, guest);
    assert.ok(waiting.status === 'pending');
    const cancel = {
        body: { action: 'cancel', application: waiting.application, guestSecret: stranger.body.guestSecret },
        requestId: crypto.randomUUID()
    };
    const forged = { ...cancel, body: { ...cancel.body, guestSecret } };
    const decision = { body: { action: 'approve', application: waiting.application }, requestId: crypto.randomUUID() };
    const hostWithoutNetwork = { ...headers };
    delete hostWithoutNetwork['x-forwarded-for'];
    assert.deepEqual(await submit(origins.host, decision, hostWithoutNetwork), { status: 'unavailable' });
    assert.deepEqual(await submit(origins.withdrawal, forged, noNetwork), { status: 'unavailable' });
    assert.deepEqual(await submit(origins.withdrawal, cancel, noNetwork), { status: 'cancelled' });
    assert.deepEqual(await submit(origins.visitor, cancel, noNetwork), { status: 'cancelled' });
    assert.deepEqual(await submit(origins.host, decision, headers), { status: 'unavailable' });
    const late = await submit(origins.visitor, { ...stranger, requestId: crypto.randomUUID() }, guest);
    assert.ok(late.status === 'pending');
    return late;
}
