import type { Context, Hono } from 'hono';
import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import { readRoomGuestSession } from '@shared-server/http/room-guest-request.ts';
import type { GroupSessionSeriesService } from '@shared-server/rallar-system/group-state/schedule/group-session-series-service.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeSeriesCommand, decodeSeriesEdit } from '@shared/api/group-sessions/group-session-series.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { assertValidRallarRouteId } from '@shared/api/rallar-validation.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { RoomEventRouteDependencies } from '../room-events/register-room-event-routes.ts';
import { toApiMutationFailureResponse, toApiMutationRouteFailure } from '../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import { requireGuestBookingApplication } from './guests/register-guest-booking-routes.ts';

export interface SeriesRouteDependencies extends Pick<RoomEventRouteDependencies, 'requireSession' | 'readRoom' | 'nowEpochMs'> {
    readonly guestBookingByApplication: Readonly<Record<string, boolean>>;
    readonly series: Pick<GroupSessionSeriesService, 'read' | 'preview' | 'readHost'> & { readonly mutate: Pick<GroupSessionSeriesService['mutate'], 'submit'> };
}

function seriesRef(context: Context): GroupRef {
    return {
        applicationId: assertValidRallarRouteId(context.req.param('applicationId')),
        workspaceId: assertValidRallarRouteId(context.req.param('workspaceId')),
        groupId: assertValidRallarRouteId(context.req.param('seriesId'))
    };
}

async function seriesActor(context: Context, ref: GroupRef, dependencies: SeriesRouteDependencies, ordinal?: number) {
    let guest;
    if (ordinal !== undefined) {
        const series = await dependencies.series.read(ref);
        const occurrence = series?.occurrences.find(date => date.ordinal === ordinal);
        if (!occurrence) throw authorizationDenied('Occurrence unavailable.');
        guest = await readRoomGuestSession({ request: context.req, roomRef: occurrence.roomRef,
            nowEpochMs: dependencies.nowEpochMs, readSnapshot: dependencies.readRoom });
    }
    const session = guest ?? await dependencies.requireSession(context.req);
    return { principalId: session.clientId, sessionId: session.sessionId };
}

export function registerGroupSeriesRoutes(app: Hono, dependencies: SeriesRouteDependencies): void {
    const path = '/api/state/apps/:applicationId/workspaces/:workspaceId/series/:seriesId';
    app.get(path, async context => {
        context.header('Cache-Control', 'no-store');
        try {
            const result = await dependencies.series.read(seriesRef(context));
            return result ? context.json(result) : context.json({ error: 'Series unavailable.' }, 404);
        } catch (error) { return toApiMutationFailureResponse(context, toError(error)); }
    });
    app.get(path + '/dates/:ordinal/host', async context => {
        context.header('Cache-Control', 'no-store');
        try {
            const ref = seriesRef(context);
            const ordinal = Number(context.req.param('ordinal'));
            if (!Number.isSafeInteger(ordinal) || ordinal < 1) throw new TypeError('Invalid occurrence.');
            return context.json(await dependencies.series.readHost(ref, ordinal, await seriesActor(context, ref, dependencies, ordinal)));
        } catch (error) { return toApiMutationFailureResponse(context, toError(error)); }
    });
    app.post(path + '/preview', async context => {
        context.header('Cache-Control', 'no-store');
        try {
            const ref = seriesRef(context);
            const actor = await seriesActor(context, ref, dependencies);
            return context.json(await dependencies.series.preview(ref, actor, decodeSeriesEdit(await context.req.json())));
        } catch (error) { return toApiMutationFailureResponse(context, toError(error)); }
    });
    app.post('/api/state/apps/:applicationId/workspaces/:workspaceId/series/:seriesId/requests/:requestId', async context => {
        context.header('Cache-Control', 'no-store');
        try {
            const ref = seriesRef(context);
            const requestId = assertApiMutationRequestId(context.req.param('requestId')!);
            const command = decodeSeriesCommand(await context.req.json());
            if (command.action === 'publish') requireGuestBookingApplication(dependencies, ref.applicationId);
            const actor = await seriesActor(context, ref, dependencies, command.action === 'accept-host' ? command.ordinal : undefined);
            const result = await dependencies.series.mutate.submit({ command: { series: ref, actor, requestId, command }, traceId: readApiRequestTraceId(context) });
            if (result.left) throw toApiMutationRouteFailure(result.left);
            return context.json(result.right!);
        } catch (error) { return toApiMutationFailureResponse(context, toError(error)); }
    });
}
