import type { Context, Hono } from 'hono';

import { readRateLimiter } from '@shared-server/http/rate-limit-service.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import type { NearbyAdmissionService } from '@shared-server/rallar-system/nearby/nearby-admission-service.ts';
import type { NearbyApplication } from '@shared-server/rallar-system/nearby/nearby-application.ts';
import type { NearbyNetworks } from '@shared-server/rallar-system/nearby/nearby-command.ts';
import type { NearbyService } from '@shared-server/rallar-system/nearby/nearby-service.ts';
import { requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeNearbyAdmissionRequest, decodeNearbyApplication } from '@shared/api/nearby/nearby-admission.ts';
import { decodeNearbyHandle } from '@shared/api/nearby/nearby-room.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { readAdmittedGuestAccess } from '../group-state/guests/read-admitted-guest-access.ts';
import {
    toApiMutationFailureResponse,
    toApiMutationRateLimitResponse
} from '../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import {
    nearbyHost,
    nearbyScope,
    readNearbySearch,
    submitNearbyMutation,
    type NearbyRoutes,
    type NearbySearch
} from './register-nearby-routes.ts';

export interface NearbyAdmissionRoutes extends NearbyRoutes {
    readonly service: Pick<NearbyService, 'list' | 'prepare' | 'resolve'>;
    readonly admissions: Pick<NearbyAdmissionService, 'prepare' | 'applicants' | 'status'>;
    readonly access: Parameters<typeof readAdmittedGuestAccess>[0];
}

const admissionLimit = new RateLimiterPolicy(60_000, 120);
const readLimit = new RateLimiterPolicy(60_000, 600);

export function registerNearbyAdmissions(app: Hono, routes: NearbyAdmissionRoutes) {
    const scope = '/api/state/apps/:applicationId/workspaces/:workspaceId';
    const path = scope + '/groups/:groupId/nearby';
    app.post(scope + '/nearby/resolve', (context) => serve(context, routes, 'resolve'));
    app.get(path + '/applicants', (context) => serve(context, routes, 'applicants'));
    app.post(path + '/status', (context) => serve(context, routes, 'status'));
    app.post(path + '/admissions/requests/:requestId', (context) => serve(context, routes, 'mutate'));
}

async function serve(
    context: Context,
    routes: NearbyAdmissionRoutes,
    action: 'resolve' | 'status' | 'applicants' | 'mutate'
) {
    context.header('Cache-Control', 'private, no-store');
    try {
        // A visitor with a saved request may recover admitted access even after network change or rollout disable.
        if (action === 'status') {
            return await readStatus(context, routes, roomFromPath(context));
        }
        const search = await readNearbySearch(context, routes);
        if (action === 'mutate') {
            return await submitAdmission(context, routes, search?.networks ?? null);
        }
        if (!search) {
            return action === 'resolve' ? context.json({ roomRef: null, kind: null }) : context.json([]);
        }
        return await readAdmissionListing(context, routes, { ...search, action });
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

interface AdmissionListing extends NearbySearch {
    readonly action: 'resolve' | 'applicants';
}

async function readAdmissionListing(
    context: Context,
    routes: NearbyAdmissionRoutes,
    search: AdmissionListing
): Promise<Response> {
    if (!readRateLimiter('nearby-' + search.action, search.networks.current, readLimit).allow()) {
        return toApiMutationRateLimitResponse(context, 'Nearby limit reached', readLimit.timebasedFilterMs);
    }
    if (search.action === 'resolve') {
        const body = requireRecord(await context.req.json(), 'Selected advertisement');
        requireExactKeys(body, ['handle'], 'Selected advertisement');
        return context.json(
            await routes.service.resolve(search.scope, search.networks, decodeNearbyHandle(body.handle))
        );
    }
    const roomRef = roomFromPath(context);
    const guest = await nearbyHost(context, roomRef);
    return context.json(
        await routes.admissions.applicants({ roomRef, principalId: guest.clientId, sessionId: guest.sessionId })
    );
}

async function submitAdmission(
    context: Context,
    routes: NearbyAdmissionRoutes,
    networks: NearbyNetworks | null
): Promise<Response> {
    const network = networks?.current ?? null;
    // A visitor can generate arbitrary proofs. Without a trusted network, share a bounded recovery budget.
    const limitKey = network ?? 'unattributed';
    let command: NearbyApplication | null;
    try {
        command = await admissionCommand(context, roomFromPath(context), network);
    }
    catch (error) {
        if (!readRateLimiter('nearby-invalid', limitKey, admissionLimit).allow()) {
            return toApiMutationRateLimitResponse(context, 'Nearby limit reached', admissionLimit.timebasedFilterMs);
        }
        throw error;
    }
    if (!command) {
        return context.json({ status: 'unavailable' });
    }
    const { action } = command.request;
    const budget = action === 'approve' || action === 'decline' ? 'decision' : action;
    // A locally generated credential can ask for verification, but cannot spend an authorized write.
    if (!readRateLimiter('nearby-admission-verify-' + budget, limitKey, readLimit).allow()) {
        return toApiMutationRateLimitResponse(context, 'Nearby limit reached', readLimit.timebasedFilterMs);
    }
    const prepared = await routes.admissions.prepare(
        command,
        networks?.previous ?? null,
        readApiRequestTraceId(context)
    );
    return await submitNearbyMutation(context, {
        prepared,
        network: limitKey,
        namespace: 'nearby-admission-' + budget,
        limit: admissionLimit
    });
}

function roomFromPath(context: Context) {
    return decodeExactGroupRef({ ...nearbyScope(context), groupId: context.req.param('groupId') }, 'Nearby room');
}

async function readStatus(context: Context, routes: NearbyAdmissionRoutes, roomRef: GroupRef) {
    const body = requireRecord(await context.req.json(), 'Visitor proof');
    requireExactKeys(body, ['guestSecret', 'application'], 'Visitor proof');
    requireString(body.guestSecret, 'Visitor proof');
    const credential = await toRoomGuestCredential(roomRef, body.guestSecret);
    if (!readRateLimiter('nearby-status', credential.clientId, admissionLimit).allow()) {
        return toApiMutationRateLimitResponse(context, 'Status limit reached', admissionLimit.timebasedFilterMs);
    }
    const status = await routes.admissions.status(
        roomRef,
        credential.clientId,
        decodeNearbyApplication(body.application)
    );
    if (status !== 'admitted') {
        return context.json({ status });
    }
    return context.json({ status, access: await readAdmittedGuestAccess(routes.access, roomRef, credential) });
}

async function admissionCommand(
    context: Context,
    roomRef: GroupRef,
    network: string | null
): Promise<NearbyApplication | null> {
    const requestId = assertApiMutationRequestId(context.req.param('requestId')!);
    const body = decodeNearbyAdmissionRequest(await context.req.json());
    if (!('guestSecret' in body)) {
        if (network === null) {
            return null;
        }
        const guest = await nearbyHost(context, roomRef);
        return { roomRef, requestId, principalId: guest.clientId, sessionId: guest.sessionId, request: body };
    }
    const credential = await toRoomGuestCredential(roomRef, body.guestSecret);
    const actor = { roomRef, requestId, principalId: credential.clientId, sessionId: credential.sessionId };
    if (body.action === 'cancel') {
        return { ...actor, request: { action: body.action, application: body.application } };
    }
    return {
        ...actor,
        request: {
            action: body.action,
            displayName: body.displayName,
            handle: body.handle,
            network,
            accessTokenDigest: await hashAuthSecret(credential.accessToken)
        }
    };
}
