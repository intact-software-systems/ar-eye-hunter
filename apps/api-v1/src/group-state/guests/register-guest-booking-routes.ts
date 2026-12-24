import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toBookingGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import type { GuestBookingCommand } from '@shared-server/rallar-system/group-state/schedule/reservations/guest-booking-command.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import {
    requireExactKeys,
    requireOneOf,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeEventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import type { Hono } from 'hono';
import { toApiMutationRouteFailure } from '../../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../../services/read-api-request-trace-id.ts';
import { toGroupStateRouteScope, type GroupStateRouteDependencies } from '../group-state-route-contracts.ts';
import { toGroupMutationErrorResponse } from '../group-state-route-errors.ts';
import { readGroupStateRouteRequest } from '../read-group-state-route-request.ts';
import { readAdmittedGuestAccess } from './read-admitted-guest-access.ts';
import { readGuestTransferCommand } from './read-guest-transfer-command.ts';

export function requireGuestBookingApplication(
    dependencies: Pick<GroupStateRouteDependencies, 'guestBookingByApplication'>,
    app: string,
    requested = true
): void {
    if (
        requested &&
        (!Object.hasOwn(dependencies.guestBookingByApplication, app) ||
            dependencies.guestBookingByApplication[app] !== true)
    ) {
        throw authorizationDenied('Guest booking is disabled for this application.');
    }
}

export function registerGuestBookingRoutes(app: Hono, dependencies: GroupStateRouteDependencies): void {
    const path = '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/session/guest';
    app.post(path + '/preview', async (context) => {
        context.header('Cache-Control', 'no-store');
        try {
            const room = { ...toGroupStateRouteScope(context), groupId: context.req.param('groupId')! };
            requireGuestBookingApplication(dependencies, room.applicationId);
            const body = requireRecord(await context.req.json(), 'Guest booking preview');
            requireExactKeys(body, ['guestSecret'], 'Guest booking preview');
            requireString(body.guestSecret, 'Guest secret');
            const guest = await toBookingGuestCredential(room, body.guestSecret);
            const preview = await dependencies.sessionDirectory.read(room, guest.clientId, 'guest-booking');
            if (!preview?.schedule.guestBooking) {
                return context.json({ error: 'Guest booking unavailable.' }, 404);
            }
            return context.json(preview);
        }
        catch (error) {
            return toGroupMutationErrorResponse(context, error);
        }
    });
    app.post(path + '/requests/:requestId', async (context) => {
        context.header('Cache-Control', 'no-store');
        try {
            const roomRef = { ...toGroupStateRouteScope(context), groupId: context.req.param('groupId')! };
            requireGuestBookingApplication(dependencies, roomRef.applicationId);
            const body = await readGroupStateRouteRequest<ApiJsonObject & { requestId?: string; }>(context);
            const { credential, command } = await readGuestBookingMutation(roomRef, body, dependencies);
            const receipt = await dependencies.writeGuestBooking({
                ...command,
                traceId: readApiRequestTraceId(context)
            });
            receipt.foldLeft((failure) => {
                throw toApiMutationRouteFailure(failure);
            });
            if (command.action !== 'claim') {
                return context.json({ accepted: true });
            }
            return context.json(await readAdmittedGuestAccess(dependencies, roomRef, credential));
        }
        catch (error) {
            return toGroupMutationErrorResponse(context, error);
        }
    });
}

interface GuestBookingMutation {
    readonly credential: Awaited<ReturnType<typeof toBookingGuestCredential>>;
    readonly command: GuestBookingCommand;
}

/** Bind the room and browser before issuing an internal command. Only digests cross the inbox boundary. */
async function readGuestBookingMutation(
    roomRef: GroupRef,
    body: ApiJsonObject & { requestId: string; },
    dependencies: Pick<GroupStateRouteDependencies, 'guestTransferWindowMsByApplication' | 'groupAdmissionQuota'>
): Promise<GuestBookingMutation> {
    const action = requireOneOf(
        body.action,
        [
            'enable-seat-alerts',
            'disable-seat-alerts',
            'reserve',
            'withdraw',
            'wait',
            'reconfirm',
            'confirm-standby',
            'accept-standby',
            'start-session',
            'accept-offer',
            'claim',
            'issue-transfer',
            'redeem-transfer',
            'cancel-transfer'
        ] as const,
        'Guest booking action'
    );
    const acceptsOffer = action === 'accept-offer' || action === 'accept-standby';
    const usesCode = action === 'issue-transfer' || action === 'redeem-transfer';
    const previous = action === 'confirm-standby' && body.previousStandbyRoom !== undefined
        ? { previousStandbyRoom: decodeExactGroupRef(body.previousStandbyRoom, 'Reviewed standby queue') }
        : action === 'accept-standby' && body.previousSeatRoom !== undefined
        ? { previousSeatRoom: decodeExactGroupRef(body.previousSeatRoom, 'Reviewed seat') }
        : {};
    requireExactKeys(body, [
        ...Object.keys(previous),
        'requestId',
        'action',
        'expectedScheduleRevision',
        'guestSecret',
        ...(action === 'enable-seat-alerts' ? ['subscription'] : []),
        ...(usesCode ? ['transferCode'] : []),
        ...(acceptsOffer ? ['offerRevision'] : [])
    ], 'Guest booking request');
    requireString(body.guestSecret, 'Guest secret');
    requirePositiveInteger(body.expectedScheduleRevision, 'Expected schedule revision');
    const credential = await toBookingGuestCredential(roomRef, body.guestSecret);
    dependencies.groupAdmissionQuota.require({
        family: 'join-admission',
        groupRef: roomRef,
        principalId: credential.clientId
    });
    const booking = {
        ...previous,
        roomRef,
        principalId: credential.clientId,
        requestId: body.requestId,
        expectedScheduleRevision: Number(body.expectedScheduleRevision)
    };
    if (action === 'enable-seat-alerts') {
        return {
            credential,
            command: { ...booking, action, subscription: decodeEventPushSubscription(body.subscription) }
        };
    }
    if (acceptsOffer) {
        requirePositiveInteger(body.offerRevision, 'Expected seat offer revision');
        return { credential, command: { ...booking, action, offerRevision: Number(body.offerRevision) } };
    }
    if (action === 'claim') {
        return {
            credential,
            command: {
                ...booking,
                action,
                guestTransport: {
                    sessionId: credential.sessionId,
                    accessTokenDigest: await hashAuthSecret(credential.accessToken)
                }
            }
        };
    }
    if (action === 'issue-transfer' || action === 'redeem-transfer') {
        return {
            credential,
            command: {
                ...booking,
                ...readGuestTransferCommand({
                    room: roomRef,
                    action,
                    code: body.transferCode,
                    windows: dependencies.guestTransferWindowMsByApplication
                })
            }
        };
    }
    return { credential, command: { ...booking, action } };
}
