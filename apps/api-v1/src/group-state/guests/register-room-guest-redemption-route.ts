import type { Context, Hono } from 'hono';

import { availableGuestSnapshot } from '@shared-server/http/available-guest-snapshot.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { countGroupPlayers, readGroupSpectatorCapacity } from '@shared/api/group-spectating.ts';
import type { Group, GroupRef } from '@shared/api/group-types.ts';
import {
    hashRoomInvitationSecret,
    isGuestInvitationVerifier,
    isRoomGuestDisplayName,
    type RoomGuestRedemption
} from '@shared/api/room-guests/invitation.ts';

import { toApiMutationRouteFailure } from '../../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../../services/read-api-request-trace-id.ts';
import { toGroupStateRouteScope, type GroupStateRouteDependencies } from '../group-state-route-contracts.ts';
import { toGroupMutationErrorResponse } from '../group-state-route-errors.ts';
import { readGroupStateRouteRequest, type GroupStateRouteRequestContext } from '../read-group-state-route-request.ts';
import { readAdmittedGuestAccess } from './read-admitted-guest-access.ts';

export function registerRoomGuestRedemptionRoute(app: Hono, dependencies: GroupStateRouteDependencies): void {
    app.post(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/guests/requests/:requestId',
        async (context) => {
            context.header('Cache-Control', 'no-store');
            try {
                const roomRef = { ...toGroupStateRouteScope(context), groupId: context.req.param('groupId') };
                const request = await readGuestRedemption(context);
                const { credential, proof } = await readGuestAdmissionProof(dependencies, roomRef, request);
                const receipt = await dependencies.writeGuestAdmission({
                    roomRef,
                    principalId: credential.clientId,
                    ...proof,
                    ...(request.displayName === undefined ? {} : { displayName: request.displayName }),
                    guestTransport: {
                        sessionId: credential.sessionId,
                        accessTokenDigest: await hashAuthSecret(credential.accessToken)
                    },
                    requestId: request.requestId,
                    traceId: readApiRequestTraceId(context)
                });
                receipt.foldLeft((failure) => {
                    throw toApiMutationRouteFailure(failure);
                });
                return context.json(await readAdmittedGuestAccess(dependencies, roomRef, credential));
            }
            catch (error) {
                return toGroupMutationErrorResponse(context, error);
            }
        }
    );
    app.post(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/guests/preview',
        (context) => previewGuestInvitation(context, dependencies)
    );
}

interface GuestAdmissionProof {
    readonly credential: Awaited<ReturnType<typeof toRoomGuestCredential>>;
    readonly proof: { readonly invitationVerifier: string; readonly participation?: 'spectator'; };
}

async function readGuestAdmissionProof(
    dependencies: GroupStateRouteDependencies,
    roomRef: GroupRef,
    request: RoomGuestRedemption
): Promise<GuestAdmissionProof> {
    const credential = await toRoomGuestCredential(roomRef, request.guestSecret);
    dependencies.groupAdmissionQuota.require({
        family: 'join-admission',
        groupRef: roomRef,
        principalId: credential.clientId
    });
    const verifier = await hashRoomInvitationSecret(request.invitationSecret);
    const group = (await dependencies.groupStateService.readCurrentSnapshot(roomRef))?.group;
    if (!group) {
        throw new TypeError('Room unavailable.');
    }
    // In rooms with a spectator, the first digest is the watch credential. Only its digest is stored.
    const watchEnabled = hasWatchInvitation(group);
    const spectator = watchEnabled && verifier === group.guestInvitation?.verifier;
    if (
        request.expectedParticipation !== undefined &&
        request.expectedParticipation !== (spectator ? 'spectator' : 'player')
    ) {
        throw new TypeError('The invitation does not match the requested participation.');
    }
    return {
        credential,
        proof: {
            invitationVerifier: watchEnabled && !spectator ? await hashRoomInvitationSecret(verifier) : verifier,
            ...(spectator && { participation: 'spectator' })
        }
    };
}

function hasWatchInvitation(group: Group | undefined): boolean {
    return group?.temporaryPlayerRoom === true && readGroupSpectatorCapacity(group.metadata) === 1;
}

async function readGuestRedemption(
    context: GroupStateRouteRequestContext
): Promise<RoomGuestRedemption & { requestId: string; }> {
    const request = await readGroupStateRouteRequest<RoomGuestRedemption & { requestId?: string; }>(context);
    if (
        Object.keys(request).some((key) =>
            !['requestId', 'invitationSecret', 'guestSecret', 'displayName', 'expectedParticipation'].includes(key)
        ) || !isGuestInvitationVerifier(request.invitationSecret) ||
        !isGuestInvitationVerifier(request.guestSecret) || request.invitationSecret === request.guestSecret
    ) {
        throw new TypeError('Redemption requires distinct invitation and guest secrets.');
    }
    if (request.displayName !== undefined && !isRoomGuestDisplayName(request.displayName)) {
        throw new TypeError('Invalid guest display name.');
    }
    return request;
}

async function previewGuestInvitation(context: Context, dependencies: GroupStateRouteDependencies) {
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
        const roomRef = { ...toGroupStateRouteScope(context), groupId: context.req.param('groupId')! };
        const snapshot = await dependencies.groupStateService.readCurrentSnapshot(roomRef);
        const group = snapshot?.group;
        const playerVerifier = hasWatchInvitation(group)
            ? await hashRoomInvitationSecret(verifier)
            : verifier;
        const now = dependencies.nowEpochMs();
        if (
            !snapshot || !group || group.kind !== 'room' || group.status !== 'active' ||
            group.guestInvitation?.verifier !== playerVerifier || group.guestInvitation.expiresAtEpochMs <= now ||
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
