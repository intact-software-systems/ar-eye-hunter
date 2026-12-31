import type { Context, Hono } from 'hono';
import { getConnInfo } from 'hono/bun';

import { readRateLimiter } from '@shared-server/http/rate-limit-service.ts';
import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import { readRoomGuestRequest } from '@shared-server/http/room-guest-request.ts';
import type { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import type { NearbyNetworks } from '@shared-server/rallar-system/nearby/nearby-command.ts';
import type { NearbyService } from '@shared-server/rallar-system/nearby/nearby-service.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import type { NearbyAdmissionResult } from '@shared/api/nearby/nearby-admission.ts';
import { decodeNearbyRoomRequest, type NearbyRoomResult } from '@shared/api/nearby/nearby-room.ts';
import { decodeStateScope, type StateScope } from '@shared/api/state-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { ApiV1Configuration } from '../configuration/api-v1-configuration.ts';
import {
    toApiMutationFailureResponse,
    toApiMutationRateLimitResponse,
    toApiMutationRouteFailure
} from '../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import { readNearbyNetworks } from './read-nearby-network.ts';

export interface NearbyRoutes {
    readonly configuration: ApiV1Configuration['nearby'];
    readonly service: Pick<NearbyService, 'list' | 'prepare'>;
    readonly nowEpochMs: () => number;
}

export interface NearbySearch {
    readonly scope: StateScope;
    readonly networks: NearbyNetworks;
}

const networkLimit = new RateLimiterPolicy(60_000, 240);
const verificationLimit = new RateLimiterPolicy(60_000, 480);
const hostLimit = new RateLimiterPolicy(60_000, 15);

export function registerNearbyRoutes(app: Hono, routes: NearbyRoutes): void {
    const path = '/api/state/apps/:applicationId/workspaces/:workspaceId';
    app.get(path + '/nearby', (context) => serveNearby(context, routes, 'search'));
    app.post(path + '/groups/:groupId/nearby/requests/:requestId', (context) => serveNearby(context, routes, 'change'));
}

async function serveNearby(context: Context, routes: NearbyRoutes, action: 'search' | 'change'): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        const search = await readNearbySearch(context, routes);
        if (action === 'search') {
            if (search && !readRateLimiter('nearby-search', search.networks.current, networkLimit).allow()) {
                return toApiMutationRateLimitResponse(context, 'Nearby limit reached', networkLimit.timebasedFilterMs);
            }
            const rooms = search ? await routes.service.list(search.scope, search.networks) : [];
            return context.json({ observedAtEpochMs: routes.nowEpochMs(), rooms });
        }
        return search ? await changeAdvertisement(context, routes, search) : context.json({ status: 'unavailable' });
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

export function nearbyScope(context: Context): StateScope {
    return decodeStateScope({
        applicationId: context.req.param('applicationId'),
        workspaceId: context.req.param('workspaceId')
    });
}

export async function readNearbySearch(context: Context, routes: NearbyRoutes): Promise<NearbySearch | undefined> {
    const scope = nearbyScope(context);
    const configuration = routes.configuration;
    if (
        !configuration?.scopes.some((candidate) =>
            candidate.applicationId === scope.applicationId && candidate.workspaceId === scope.workspaceId
        )
    ) {
        return undefined;
    }
    const networks = await readNearbyNetworks({
        scope,
        peerAddress: context.env ? getConnInfo(context).remote.address : undefined,
        headers: context.req.raw.headers,
        policy: configuration.policy,
        nowEpochMs: routes.nowEpochMs()
    });
    return networks ? { scope, networks } : undefined;
}

export async function nearbyHost(context: Context, roomRef: GroupRef) {
    const guest = await readRoomGuestRequest(context.req, roomRef);
    if (!guest || guest.seatBinding) {
        throw authorizationDenied('A room host credential is required.');
    }
    return guest;
}

async function changeAdvertisement(context: Context, routes: NearbyRoutes, search: NearbySearch): Promise<Response> {
    const roomRef = decodeExactGroupRef({ ...search.scope, groupId: context.req.param('groupId') }, 'Nearby room');
    const guest = await nearbyHost(context, roomRef);
    if (!readRateLimiter('nearby-verify', search.networks.current, verificationLimit).allow()) {
        return toApiMutationRateLimitResponse(context, 'Nearby limit reached', verificationLimit.timebasedFilterMs);
    }
    if (!readRateLimiter('nearby-host', guest.clientId, hostLimit).allow()) {
        return toApiMutationRateLimitResponse(context, 'Host limit reached', hostLimit.timebasedFilterMs);
    }
    const prepared = await routes.service.prepare({
        roomRef,
        principalId: guest.clientId,
        sessionId: guest.sessionId,
        network: search.networks.current,
        requestId: assertApiMutationRequestId(context.req.param('requestId')!),
        request: decodeNearbyRoomRequest(await context.req.json())
    }, readApiRequestTraceId(context));
    return await submitNearbyMutation(context, {
        prepared,
        network: search.networks.current,
        namespace: 'nearby-change',
        limit: networkLimit
    });
}

interface NearbyMutation {
    readonly prepared: {
        enqueue(): Promise<
            Either<AppInboxFailure, RallarServerAppInbox.Admission<NearbyRoomResult | NearbyAdmissionResult>>
        >;
    } | null;
    readonly network: string;
    readonly namespace: string;
    readonly limit: RateLimiterPolicy;
}

export async function submitNearbyMutation(
    context: Context,
    { prepared, network, namespace, limit }: NearbyMutation
): Promise<Response> {
    if (!prepared) {
        return context.json({ status: 'unavailable' });
    }
    if (!readRateLimiter(namespace, network, limit).allow()) {
        return toApiMutationRateLimitResponse(context, 'Nearby limit reached', limit.timebasedFilterMs);
    }
    const admitted = await prepared.enqueue();
    if (admitted.left) {
        return toApiMutationFailureResponse(context, toApiMutationRouteFailure(admitted.left));
    }
    const result = await admitted.right!.wait();
    return result.left === undefined
        ? context.json(result.right!)
        : toApiMutationFailureResponse(context, toApiMutationRouteFailure(result.left));
}
