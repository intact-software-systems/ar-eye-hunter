import type { Context, Hono } from 'hono';

import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import type { GuestEventCreation } from '@shared-server/rallar-system/room-events/guest-event-creation.ts';
import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { assertDestinationCapacity } from '@shared/api/room-guests/court-destination-policy.ts';
import {
    hashRoomInvitationSecret,
    isGuestInvitationVerifier,
    isRoomGuestDisplayName
} from '@shared/api/room-guests/invitation.ts';
import {
    resolveTemporaryRoomCapacity,
    type GuestEventPolicy,
    type TemporaryRoomPolicy
} from '@shared/api/room-guests/temporary-room-policy.ts';
import {
    assertGuestCourtActivities,
    decodeGuestEventMatch,
    type CreateGuestEvent,
    type CreateTemporaryRoom,
    type GuestEventMatch
} from '@shared/api/room-guests/temporary-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { requireGatheringSession } from '../../matchmaking/read-matchmaking-actor.ts';
import { toApiMutationRouteFailure } from '../../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../../services/read-api-request-trace-id.ts';
import { toGroupStateRouteScope, type GroupStateRouteDependencies } from '../group-state-route-contracts.ts';
import { toGroupMutationErrorResponse } from '../group-state-route-errors.ts';
import { readGroupStateRouteRequest } from '../read-group-state-route-request.ts';
import { admitGuestCreationWithinLimits } from './admit-guest-creation-within-limits.ts';
import { readAdmittedGuestAccess } from './read-admitted-guest-access.ts';

type GuestCreationPolicy =
    | { readonly kind: 'temporary-room'; readonly policy: TemporaryRoomPolicy; }
    | { readonly kind: 'guest-event'; readonly policy: GuestEventPolicy; };

interface GuestCreationRequest
    extends
        CreateTemporaryRoom,
        Partial<Pick<CreateGuestEvent, 'courtActivities' | 'courtCapacities' | 'lifetimeMs' | 'match'>> {
    readonly requestId: string;
}

interface GuestEventCourtsInput {
    readonly groupId: string;
    readonly activities?: readonly string[];
    readonly match?: GuestEventMatch;
    readonly capacities?: readonly number[];
    readonly policy: GuestEventPolicy;
    readonly capacity: number;
}

export function registerTemporaryRoomRoutes(app: Hono, dependencies: GroupStateRouteDependencies): void {
    app.post(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/temporary-rooms/requests/:requestId',
        (context) => createTemporaryRoom(context, dependencies)
    );
    app.post(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/guest-events/requests/:requestId',
        (context) => createGuestEvent(context, dependencies)
    );
}

async function createTemporaryRoom(context: Context, dependencies: GroupStateRouteDependencies) {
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
        if (result.left) {
            return toGroupMutationErrorResponse(context, toApiMutationRouteFailure(result.left));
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

async function createGuestEvent(context: Context, dependencies: GroupStateRouteDependencies) {
    context.header('Cache-Control', 'no-store');
    try {
        const prepared = await prepareGuestCreation(context, dependencies, 'guest-event');
        if (prepared instanceof Response) {
            return prepared;
        }
        const { creation, courts, credential, match } = prepared;
        if (!courts) {
            throw new TypeError('Guest event creation requires courts.');
        }
        const result = await dependencies.createGuestEvent.submit({
            command: { ...creation, courts, ...(match && { match }) },
            traceId: readApiRequestTraceId(context)
        });
        if (result.left) {
            return toGroupMutationErrorResponse(context, toApiMutationRouteFailure(result.left));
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

function resolveGuestCreationPolicy(
    scope: StateScope,
    dependencies: GroupStateRouteDependencies,
    kind: GuestCreationPolicy['kind']
): GuestCreationPolicy | undefined {
    const { applicationId, workspaceId } = scope;
    function resolve<T extends TemporaryRoomPolicy>(policies: Readonly<Record<string, T>>) {
        const policy = Object.hasOwn(policies, applicationId) ? policies[applicationId] : undefined;
        return policy?.workspaceId === undefined || policy.workspaceId === workspaceId ? policy : undefined;
    }
    if (kind === 'guest-event') {
        const policy = resolve(dependencies.guestEventPolicies);
        return policy && { kind, policy };
    }
    const policy = resolve(dependencies.temporaryRoomPolicies);
    return policy && { kind, policy };
}

async function prepareGuestCreation(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    kind: GuestCreationPolicy['kind']
) {
    const scope = toGroupStateRouteScope(context);
    const grant = resolveGuestCreationPolicy(scope, dependencies, kind);
    if (!grant) {
        const denied = authorizationDenied('Guest creation is disabled for this scope.');
        return toGroupMutationErrorResponse(context, denied);
    }
    const { policy } = grant;
    const request = await readGuestCreationRequest(context, kind);
    const match = request.match === undefined
        ? undefined
        : await readEventHost(context, dependencies, decodeGuestEventMatch(request.match, scope));
    const capacity = resolveTemporaryRoomCapacity(policy, request.capacity);
    const digest = await hashRoomInvitationSecret(
        JSON.stringify([kind, scope.applicationId, scope.workspaceId, request.requestId, request.guestSecret])
    );
    const roomRef = { ...scope, groupId: (kind === 'guest-event' ? 'event-' : 'temporary-') + digest };
    const credential = await toRoomGuestCredential(roomRef, request.guestSecret);
    const lifetimeMs = resolveGuestLifetime(policy, request.lifetimeMs);
    const courts = grant.kind === 'guest-event'
        ? toGuestEventCourts({
            groupId: roomRef.groupId,
            capacities: request.courtCapacities,
            activities: request.courtActivities,
            match,
            policy: grant.policy,
            capacity
        })
        : null;
    const existing = await dependencies.groupStateService.readCurrentSnapshot(roomRef);
    if (!existing) {
        const refused = admitGuestCreationWithinLimits({ context, scope, kind, policy });
        if (refused) {
            return refused;
        }
    }
    const spectatorCapacity = kind === 'temporary-room' ? policy.spectatorCapacity : undefined;
    const creation = {
        roomRef,
        principalId: credential.clientId,
        requestId: request.requestId,
        capacity,
        ...(spectatorCapacity && { spectatorCapacity }),
        invitationVerifier: spectatorCapacity
            ? await hashRoomInvitationSecret(request.invitationVerifier)
            : request.invitationVerifier,
        ...(request.displayName === undefined ? {} : { displayName: request.displayName }),
        lifetimeMs,
        emptyReturnWindowMs: Math.min(policy.emptyReturnWindowMs, lifetimeMs),
        guestTransport: {
            sessionId: credential.sessionId,
            accessTokenDigest: await hashAuthSecret(credential.accessToken)
        }
    };
    return { creation, credential, courts, match };
}

function resolveGuestLifetime(policy: GuestCreationPolicy['policy'], lifetimeMs = policy.lifetimeMs): number {
    if (!Number.isSafeInteger(lifetimeMs) || lifetimeMs < 1000 || lifetimeMs > policy.lifetimeMs) {
        throw new TypeError('Requested lifetime is outside the application policy.');
    }
    return lifetimeMs;
}

async function readEventHost(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    proposal: GuestEventMatch
): Promise<NonNullable<GuestEventCreation['match']>> {
    const session = await requireGatheringSession(context, proposal.source, {
        readSnapshot: (ref) => dependencies.groupStateService.readCurrentSnapshot(ref),
        nowEpochMs: dependencies.nowEpochMs
    });
    return { ...proposal, principalId: session.clientId, sessionId: session.sessionId };
}

async function readGuestCreationRequest(
    context: Context,
    kind: GuestCreationPolicy['kind']
): Promise<GuestCreationRequest> {
    const request = await readGroupStateRouteRequest<Partial<GuestCreationRequest>>(context);
    const allowed = ['requestId', 'guestSecret', 'invitationVerifier', 'displayName', 'capacity'];
    if (kind === 'guest-event') {
        allowed.push('courtActivities', 'courtCapacities', 'lifetimeMs', 'match');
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
    return { ...request, guestSecret: request.guestSecret, invitationVerifier: request.invitationVerifier };
}

function toGuestEventCourts(
    { groupId, capacities, activities, match, policy, capacity }: GuestEventCourtsInput
): readonly RoomEvent.CourtSetup[] {
    if (!Array.isArray(capacities) || !capacities.length || capacities.length > policy.maximumCourts) {
        throw new TypeError('Requested court count is outside the application policy.');
    }
    if (activities !== undefined) {
        assertGuestCourtActivities(activities, capacities.length, match);
        if (activities.some((activity) => !policy.courtActivities?.includes(activity))) {
            throw new TypeError('Unsupported court activity.');
        }
        if (hasConflictingActivities(policy, activities)) {
            throw new TypeError('Choose one activity per game for this event.');
        }
    }
    return capacities.map((seats, index) => {
        assertDestinationCapacity(policy.courtDestinations, activities?.[index], seats);
        if (!Number.isSafeInteger(seats) || seats < 1 || seats > capacity) {
            throw new TypeError('Invalid guest court capacity.');
        }
        return {
            groupId: groupId + '-court-' + (index + 1),
            capacity: Number(seats),
            ...(activities && { activity: activities[index] })
        };
    });
}

function hasConflictingActivities(policy: GuestEventPolicy, activities: readonly string[]): boolean {
    const selected = policy.courtDestinations?.filter((court) => activities.includes(court.activity)) ?? [];
    return selected.some((court, index) =>
        selected.slice(0, index).some((other) =>
            isSameGroupScope(court.destination, other.destination) &&
            court.namespace === other.namespace && court.storeName === other.storeName
        )
    );
}
