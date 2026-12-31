import type { Context, Hono } from 'hono';

import { readRateLimiter } from '@shared-server/http/rate-limit-service.ts';
import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import { readRoomGuestRequest } from '@shared-server/http/room-guest-request.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import {
    readRoomGuestCredential,
    toRoomGuestCredential
} from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { computeSha256CanonicalJson } from '@shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts';
import type { EventInvitationService } from '@shared-server/rallar-system/room-events/invitations/event-invitation-service.ts';
import type {
    InvitationActor,
    InvitationSubmission
} from '@shared-server/rallar-system/room-events/invitations/invitation-command.ts';
import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import { requireExactKeys, requireString } from '@shared/api/exact-object-decoding.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodeEventDecision,
    decodeEventInvitationId,
    decodeEventSource
} from '@shared/api/room-events/event-invitation.ts';
import {
    hashRoomInvitationSecret,
    isGuestInvitationVerifier,
    isRoomGuestDisplayName
} from '@shared/api/room-guests/invitation.ts';
import { decodeStateScope, type StateScope } from '@shared/api/state-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { readAdmittedGuestAccess } from '../group-state/guests/read-admitted-guest-access.ts';
import {
    toApiMutationFailureResponse,
    toApiMutationRateLimitResponse,
    toApiMutationRouteFailure
} from '../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import type { RoomEventRouteDependencies } from './register-room-event-routes.ts';

export interface EventInvitationRoutes {
    readonly scopes: readonly StateScope[];
    readonly access: Parameters<typeof readAdmittedGuestAccess>[0];
    readonly service: Pick<EventInvitationService, 'submit' | 'view'>;
    readonly requireSession: RoomEventRouteDependencies['requireSession'];
}

const viewLimit = new RateLimiterPolicy(60_000, 120);
const mutationLimit = new RateLimiterPolicy(60_000, 30);

export function registerEventInvitationRoutes(app: Hono, routes: EventInvitationRoutes) {
    const path = '/api/state/apps/:applicationId/workspaces/:workspaceId/event-invitations';
    app.post(path + '/view', (context) => serve(context, routes, 'view'));
    app.post(path + '/requests/:requestId', (context) => serve(context, routes, 'mutate'));
}

async function serve(context: Context, routes: EventInvitationRoutes, operation: 'view' | 'mutate') {
    context.header('Cache-Control', 'private, no-store');
    try {
        const body = await context.req.json<ApiJsonValue>();
        if (!isApiJsonObject(body)) {
            throw new TypeError('Invalid invitation body.');
        }
        requireExactKeys(body, operation === 'view' ? ['source'] : ['source', 'request'], 'Invitation');
        const actor = await invitationActor(context, routes, decodeEventSource(body.source));
        const limit = operation === 'view' ? viewLimit : mutationLimit;
        if (!readRateLimiter('event-invitations-' + operation, actor.principalId, limit).allow()) {
            return toApiMutationRateLimitResponse(context, 'Too many invitation requests', limit.timebasedFilterMs);
        }
        if (operation === 'view') {
            return context.json(await routes.service.view(actor));
        }
        if (!isApiJsonObject(body.request)) {
            throw new TypeError('Invalid invitation request.');
        }
        return await submitInvitation({ context, routes, actor, body: body.request });
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

interface InvitationHttpInput {
    readonly context: Context;
    readonly routes: EventInvitationRoutes;
    readonly actor: InvitationActor;
    readonly body: ApiJsonObject;
}
async function submitInvitation({ context, routes, actor, body }: InvitationHttpInput) {
    const requestId = assertApiMutationRequestId(context.req.param('requestId')!);
    const { request, credential } = await invitationRequest(
        actor,
        requestId,
        body
    );
    const result = await routes.service.submit({ ...actor, requestId, request }, readApiRequestTraceId(context));
    if (result.left) {
        return toApiMutationFailureResponse(context, toApiMutationRouteFailure(result.left));
    }
    const outcome = result.right!;
    if (outcome.status === 'admitted' && request.action === 'claim' && credential) {
        const access = await readAdmittedGuestAccess(routes.access, request.lobby, credential);
        return context.json({ ...outcome, access });
    }
    return context.json(outcome);
}

async function invitationActor(
    context: Context,
    routes: EventInvitationRoutes,
    source: InvitationActor['source']
): Promise<InvitationActor> {
    const scope = decodeStateScope({
        applicationId: context.req.param('applicationId'),
        workspaceId: context.req.param('workspaceId')
    });
    if (!isSameGroupScope(scope, source)) {
        throw new TypeError('Invitation source differs from its HTTP scope.');
    }
    if (!routes.scopes.some((candidate) => isSameGroupScope(candidate, scope))) {
        throw authorizationDenied('Event invitations are unavailable in this workspace.');
    }
    const guest = await readRoomGuestRequest(context.req, 'groupId' in source ? source : undefined);
    if (guest?.seatBinding || Boolean(guest) !== ('groupId' in source)) {
        throw authorizationDenied('Use the credential for your own party.');
    }
    const session = guest ?? await routes.requireSession(context.req);
    return { source, principalId: session.clientId, sessionId: session.sessionId };
}

interface PreparedRequest {
    readonly request: InvitationSubmission['request'];
    readonly credential?: Awaited<ReturnType<typeof toRoomGuestCredential>>;
}

async function invitationRequest(
    { source, principalId }: InvitationActor,
    requestId: string,
    body: ApiJsonObject
): Promise<PreparedRequest> {
    const { action } = body;
    const account = 'partyId' in source;
    if (action === 'claim') {
        return claim(source, body);
    }
    if (action === 'invite' && account) {
        requireExactKeys(body, ['action', 'recipientId', 'lobby'], 'Friend invitation');
        requireString(body.recipientId, 'Friend');
        const lobby = destination(source, body.lobby);
        const invitationId = computeSha256CanonicalJson({ source, principalId, requestId });
        return { request: { action, invitationId, recipientId: body.recipientId, lobby } };
    }
    if (!account && (action === 'open' || action === 'offer')) {
        if (!isGuestInvitationVerifier(body.pairingSecret)) {
            throw new TypeError('Invalid pairing secret.');
        }
        const invitationId = await hashRoomInvitationSecret(body.pairingSecret);
        if (action === 'offer') {
            requireExactKeys(body, ['action', 'pairingSecret'], 'Pairing offer');
            return { request: { action, invitationId } };
        }
        requireExactKeys(body, ['action', 'lobby', 'pairingSecret', 'organizerToken'], 'Pairing');
        requireString(body.organizerToken, 'Organizer credential');
        const lobby = destination(source, body.lobby);
        const organizer = await readRoomGuestCredential(body.organizerToken);
        if (!organizer || organizer.seatBinding || !isSameGroupRef(organizer.roomRef, lobby)) {
            throw authorizationDenied('A credential for this event lobby is required.');
        }
        return { request: { action, invitationId, lobby, organizerSessionId: organizer.sessionId } };
    }
    const request = decodeEventDecision(body);
    if (account && request.action === 'confirm') {
        throw new TypeError('Only guest parties confirm a pairing code.');
    }
    return { request };
}

function destination(source: InvitationActor['source'], value: ApiJsonValue | undefined) {
    const lobby = decodeExactGroupRef(value, 'Destination lobby');
    if (!isSameGroupScope(source, lobby)) {
        throw new TypeError('Destination lobby belongs to another workspace.');
    }
    return lobby;
}

async function claim(source: InvitationActor['source'], body: ApiJsonObject): Promise<PreparedRequest> {
    requireExactKeys(body, ['action', 'lobby', 'invitationId', 'guestSecret', 'displayName'], 'Event claim');
    const lobby = destination(source, body.lobby);
    const invitationId = decodeEventInvitationId(body.invitationId);
    if ('partyId' in source) {
        if (body.guestSecret !== null || body.displayName !== null) {
            throw new TypeError('An account claim cannot include a guest identity.');
        }
        return { request: { action: 'claim', invitationId, lobby, guest: null } };
    }
    requireString(body.guestSecret, 'Guest secret');
    if (!isRoomGuestDisplayName(body.displayName)) {
        throw new TypeError('Invalid guest display name.');
    }
    const credential = await toRoomGuestCredential(lobby, body.guestSecret);
    const guest = {
        principalId: credential.clientId,
        sessionId: credential.sessionId,
        displayName: body.displayName,
        accessTokenDigest: await hashAuthSecret(credential.accessToken)
    };
    return { request: { action: 'claim', lobby, invitationId, guest }, credential };
}
