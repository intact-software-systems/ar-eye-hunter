import { availableGuestSnapshot } from '@shared-server/http/available-guest-snapshot.ts';
import { readRateLimiter } from '@shared-server/http/rate-limit-service.ts';
import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { countGroupPlayers } from '@shared/api/group-spectating.ts';
import {
    hashRoomInvitationSecret,
    isGuestInvitationVerifier,
    isRoomGuestDisplayName
} from '@shared/api/room-guests/invitation.ts';
import { resolveTemporaryRoomCapacity, type GuestEventPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';
import type { CreateGuestEvent } from '@shared/api/room-guests/temporary-room.ts';
import { RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';
import type { Context, Hono } from 'hono';
import { toApiMutationRateLimitResponse, toApiMutationRouteFailure } from '../../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../../services/read-api-request-trace-id.ts';
import { toGroupStateRouteScope, type GroupStateRouteDependencies } from '../group-state-route-contracts.ts';
import { toGroupMutationErrorResponse } from '../group-state-route-errors.ts';
import { readGroupStateRouteRequest } from '../read-group-state-route-request.ts';
import { readAdmittedGuestAccess } from './read-admitted-guest-access.ts';

async function prepareGuestCreation(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    kind: 'temporary-room' | 'guest-event'
) {
    const scope = toGroupStateRouteScope(context);
    const policies = kind === 'guest-event' ? dependencies.guestEventPolicies : dependencies.temporaryRoomPolicies;
    const policy = Object.hasOwn(policies, scope.applicationId) ? policies[scope.applicationId] : undefined;
    if (!policy) {
        throw authorizationDenied('Guest creation is disabled for this application.');
    }
    const request = await readGroupStateRouteRequest<Partial<CreateGuestEvent> & { requestId?: string; }>(context);
    const allowed = ['requestId', 'guestSecret', 'invitationVerifier', 'displayName', 'capacity'];
    if (kind === 'guest-event') {
        allowed.push('courtCapacities', 'lifetimeMs');
    }
    if (
        !isGuestInvitationVerifier(request.guestSecret) || !isGuestInvitationVerifier(request.invitationVerifier) ||
        (request.guestSecret === request.invitationVerifier ||
            await hashRoomInvitationSecret(request.guestSecret) === request.invitationVerifier) ||
        (request.displayName !== undefined && !isRoomGuestDisplayName(request.displayName)) ||
        Object.keys(request).some((key) => !allowed.includes(key))
    ) {
        throw new TypeError('Invalid guest creation request.');
    }
    const capacity = resolveTemporaryRoomCapacity(policy, request.capacity);
    const digest = await hashRoomInvitationSecret(
        JSON.stringify([kind, scope.applicationId, scope.workspaceId, request.requestId, request.guestSecret])
    );
    const roomRef = { ...scope, groupId: (kind === 'guest-event' ? 'event-' : 'temporary-') + digest };
    const credential = await toRoomGuestCredential(roomRef, request.guestSecret);
    const lifetimeMs = request.lifetimeMs === undefined ? policy.lifetimeMs : request.lifetimeMs;
    if (!Number.isSafeInteger(lifetimeMs) || lifetimeMs < 1000 || lifetimeMs > policy.lifetimeMs) {
        throw new TypeError('Requested lifetime is outside the application policy.');
    }
    const courts = kind === 'guest-event'
        ? guestEventCourts({
            groupId: roomRef.groupId,
            capacities: request.courtCapacities,
            policy: dependencies.guestEventPolicies[scope.applicationId],
            capacity
        })
        : null;
    const existing = await dependencies.groupStateService.readCurrentSnapshot(roomRef);
    if (!existing) {
        const limiter = readRateLimiter(
            kind + '-creation',
            scope.applicationId,
            new RateLimiterPolicy(policy.creationWindowMs, policy.creationLimit)
        );
        if (!limiter.allow()) {
            return toApiMutationRateLimitResponse(context, 'Guest creation limit reached.', policy.creationWindowMs);
        }
    }
    const creation = {
        roomRef,
        principalId: credential.clientId,
        requestId: request.requestId,
        capacity,
        invitationVerifier: request.invitationVerifier,
        ...(request.displayName === undefined ? {} : { displayName: request.displayName }),
        lifetimeMs,
        emptyReturnWindowMs: Math.min(policy.emptyReturnWindowMs, lifetimeMs),
        guestTransport: {
            sessionId: credential.sessionId,
            accessTokenDigest: await hashAuthSecret(credential.accessToken)
        }
    };
    return { creation, credential, courts };
}

interface GuestEventCourtsInput {
    readonly groupId: string;
    readonly capacities?: readonly number[];
    readonly policy: GuestEventPolicy;
    readonly capacity: number;
}

function guestEventCourts({ groupId, capacities, policy, capacity }: GuestEventCourtsInput) {
    if (!Array.isArray(capacities) || !capacities.length || capacities.length > policy.maximumCourts) {
        throw new TypeError('Requested court count is outside the application policy.');
    }
    return capacities.map((seats, index) => {
        if (!Number.isSafeInteger(seats) || seats < 1 || seats > capacity) {
            throw new TypeError('Invalid guest court capacity.');
        }
        return { groupId: groupId + '-court-' + (index + 1), capacity: Number(seats) };
    });
}

export function registerTemporaryRoomRoutes(app: Hono, dependencies: GroupStateRouteDependencies): void {
    app.post(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/temporary-rooms/requests/:requestId',
        async (context) => {
            context.header('Cache-Control', 'no-store');
            try {
                const prepared = await prepareGuestCreation(context, dependencies, 'temporary-room');
                if (prepared instanceof Response) {
                    return prepared;
                }
                const { creation, credential } = prepared;
                const result = await dependencies.writeTemporaryRoomCreation({
                    ...creation,
                    traceId: readApiRequestTraceId(context)
                });
                result.foldLeft((failure) => {
                    throw toApiMutationRouteFailure(failure);
                });
                return context.json({
                    room: creation.roomRef,
                    access: await readAdmittedGuestAccess(dependencies, creation.roomRef, credential)
                });
            }
            catch (error) {
                return toGroupMutationErrorResponse(context, error);
            }
        }
    );
    app.post(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/guest-events/requests/:requestId',
        async (context) => {
            context.header('Cache-Control', 'no-store');
            try {
                const prepared = await prepareGuestCreation(context, dependencies, 'guest-event');
                if (prepared instanceof Response) {
                    return prepared;
                }
                const { creation, courts, credential } = prepared;
                if (!courts) {
                    throw new TypeError('Guest event creation requires courts.');
                }
                const result = await dependencies.createGuestEvent.submit({
                    command: { ...creation, courts },
                    traceId: readApiRequestTraceId(context)
                });
                if (result.left) {
                    throw toApiMutationRouteFailure(result.left);
                }
                return context.json({
                    room: creation.roomRef,
                    access: await readAdmittedGuestAccess(dependencies, creation.roomRef, credential)
                });
            }
            catch (error) {
                return toGroupMutationErrorResponse(context, error);
            }
        }
    );
    app.post(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/guests/preview',
        async (context) => {
            context.header('Cache-Control', 'no-store');
            try {
                const request = await context.req.json<ApiJsonValue>();
                if (
                    !isApiJsonObject(request) ||
                    !isGuestInvitationVerifier(request.invitationSecret) || Object.keys(request).length !== 1
                ) {
                    throw new TypeError('Preview requires an invitation secret.');
                }
                const verifier = await hashRoomInvitationSecret(request.invitationSecret);
                const roomRef = { ...toGroupStateRouteScope(context), groupId: context.req.param('groupId') };
                const snapshot = await dependencies.groupStateService.readCurrentSnapshot(roomRef);
                const group = snapshot?.group;
                const now = dependencies.nowEpochMs();
                if (
                    !snapshot || !group || group.kind !== 'room' || group.status !== 'active' ||
                    group.guestInvitation?.verifier !== verifier || group.guestInvitation.expiresAtEpochMs <= now ||
                    (group.expiresAtEpochMs !== null && group.expiresAtEpochMs <= now) ||
                    (!await availableGuestSnapshot(snapshot, now, dependencies.isTemporaryGroupAvailable)) ||
                    (group.purgeAfterEpochMs !== null && group.purgeAfterEpochMs <= now)
                ) {
                    return context.json({ error: 'Invitation unavailable.' }, 404);
                }
                const capacity = group.maxMembers ?? dependencies.groupDefaultMaxMembers;
                return context.json({
                    displayName: group.displayName,
                    capacity,
                    availableSeats: capacity === null ? null : Math.max(0, capacity - countGroupPlayers(snapshot))
                });
            }
            catch (error) {
                return toGroupMutationErrorResponse(context, error);
            }
        }
    );
}
