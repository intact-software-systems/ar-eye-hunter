import { availableGuestSnapshot } from '@shared-server/http/available-guest-snapshot.ts';
import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import { readRoomGuestRequest, requireRoomGuestSeat } from '@shared-server/http/room-guest-request.ts';
import { readRoomLobbyPolicy } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import {
    Hono,
    type Context,
    type Next
} from 'hono';
import { etag, RETAINED_304_HEADERS } from 'hono/etag';

import { isPostgresServerFailure } from '@shared-server/postgres/postgres-failure.ts';
import {
    computeGroupDirectoryPage,
    matchesGroupDirectoryQuery
} from '@shared-server/rallar-system/group-state/directory/compute-group-directory-page.ts';
import {
    decodeGroupDirectoryQuery,
    type GroupDirectoryQuery
} from '@shared-server/rallar-system/group-state/directory/decode-group-directory-query.ts';
import {
    isStateEventCursorExpired,
    toKeptStateEventPageQuery
} from '@shared-server/rallar-system/state-events/retention/kept-state-event-page.ts';
import { computeStateEventCutoffs } from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';
import { readStateEventListQuery } from '@shared-server/rallar-system/state-events/state-event-listing.ts';
import { RtcTopologyRepositoryInvariantCorruptionError } from '@shared-server/rallar-system/topology/persistence/rtc-topology-errors.ts';
import type { RttMeasurementInfo } from '@shared/api/api-config.ts';
import type { GroupDirectoryPage } from '@shared/api/group-directory/group-directory-types.ts';
import type { GroupTopicSubscriptionList } from '@shared/api/group-publication/group-topic-subscriptions.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { RoomCheckpoint } from '@shared/api/room-directors/room-checkpoint.ts';
import type { GroupStateSnapshotReadOptions, StateSnapshotReadResult } from '@shared/api/state-snapshot-read.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { isGroupSnapshotCausalRevisionCovered } from '@shared/repository/group-state-snapshot-revision.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { readGroupSnapshotPointQuery } from '../routes/state-snapshot-read/state-snapshot-read-query.ts';
import { writeGroupSnapshotHeaders } from '../routes/state-snapshot-read/state-snapshot-read-response.ts';
import { toExpiredStateEventCursorResponse } from '../state-event-retention/to-expired-state-event-cursor-response.ts';
import {
    isGroupStateRouteSnapshotDirectoryListed,
    isGroupStateRouteSnapshotReadable,
    requireRoomRouteSession,
    type GroupStateRouteAuthorization
} from './group-state-route-authorization.ts';
import {
    toGroupStateRouteScope,
    type GroupStateRouteDependencies
} from './group-state-route-contracts.ts';
import { toGroupStateErrorResponse } from './group-state-route-errors.ts';

interface ReadAuthorizedGroupSnapshotInput {
    readonly context: Context;
    readonly roomRef: GroupRef;
    readonly query: GroupStateSnapshotReadOptions;
}

interface ReadGroupDirectoryPageInput {
    readonly scope: StateScope;
    readonly principalId: string | undefined;
    readonly requesterSessionId: string | null;
    readonly query: GroupDirectoryQuery;
}

class GroupDirectoryLatencyReadError extends Error {
    readonly status = 500;
    readonly code: string;

    constructor(cause: Error) {
        super('Directory latency evidence is unavailable', { cause });
        this.name = 'GroupDirectoryLatencyReadError';
        this.code = cause instanceof RtcTopologyRepositoryInvariantCorruptionError
            ? cause.code
            : 'directory-latency-unavailable';
    }
}

const GROUPS_PATH = '/api/state/apps/:applicationId/workspaces/:workspaceId/groups';
const GROUP_DIRECTORY_PATH = '/api/state/apps/:applicationId/workspaces/:workspaceId/group-directory';
const GROUP_PATH = `${GROUPS_PATH}/:groupId`;
const directoryEtag = etag({
    retainedHeaders: [
        ...RETAINED_304_HEADERS,
        'access-control-allow-origin',
        'access-control-allow-credentials',
        'access-control-expose-headers'
    ]
});

export function registerGroupStateReadRoutes(
    app: Hono,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): void {
    app.get(GROUPS_PATH, (context) => readGroupSnapshotList(context, dependencies, authorization));
    app.use(GROUP_DIRECTORY_PATH, revalidateGroupDirectory);
    app.get(GROUP_DIRECTORY_PATH, (context) => readGroupDirectory(context, dependencies, authorization));
    app.get(GROUP_PATH, (context) => readGroupSnapshot(context, dependencies, authorization));
    app.get(`${GROUP_PATH}/checkpoint`, (context) => readRoomCheckpoint(context, dependencies, authorization));
    app.get(
        `${GROUP_PATH}/events`,
        (context) => readGroupEventArray(context, dependencies, authorization)
    );
    app.get(
        `${GROUP_PATH}/events/page`,
        (context) => readGroupEventPage(context, dependencies, authorization)
    );
    app.get(
        `${GROUP_PATH}/sessions/:sessionId/subscriptions`,
        (context) => readGroupTopicSubscriptionList(context, dependencies, authorization)
    );
}

async function revalidateGroupDirectory(context: Context, next: Next): Promise<void> {
    await next();
    context.header('Vary', 'Authorization, x-client-id', { append: true });
    if (context.res.status !== 200) {
        context.header('Cache-Control', 'no-store');
        return;
    }

    context.header('Cache-Control', 'private, no-cache');
    await directoryEtag(context, async () => {});
}

async function readGroupSnapshotList(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<Response> {
    try {
        const scope = toGroupStateRouteScope(context);
        const authSession = await authorization.readStrictAuthSession(context.req);
        const snapshots = authSession
            ? (await dependencies.groupStateService.listSnapshotsForPrincipal(scope, authSession.clientId))
                .filter((snapshot) => isGroupStateRouteSnapshotReadable(snapshot, authSession.clientId))
            : await dependencies.groupStateService.listSnapshots(scope);
        hydrateGroupSnapshots(dependencies, snapshots);

        return context.json(snapshots);
    }
    catch (error) {
        return toGroupStateErrorResponse(context, error);
    }
}

/** Always authenticated, whatever the strict read switch says: a session reads only its own subscriptions. */
async function readGroupTopicSubscriptionList(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<Response> {
    try {
        const authSession = await requireRoomRouteSession(context, dependencies, 'temporary-room');
        const sessionId = context.req.param('sessionId')!;
        authorization.assertSelfSession(authSession, sessionId);
        const subscriptions = await dependencies.groupStateService.readGroupSessionTopicSubscriptions(
            { ...toGroupStateRouteScope(context), groupId: context.req.param('groupId')! },
            sessionId
        );
        return context.json({ subscriptions } satisfies GroupTopicSubscriptionList);
    }
    catch (error) {
        return toGroupStateErrorResponse(context, error);
    }
}

async function readGroupDirectory(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<Response> {
    try {
        const authSession = await authorization.readStrictAuthSession(context.req);
        return await decodeGroupDirectoryQuery(new URL(context.req.raw.url).searchParams).fold<Promise<Response>>(
            (issues) =>
                Promise.resolve(
                    context.json({ error: issues.join('; '), code: 'invalid-group-directory-query' }, 400)
                ),
            async (query) =>
                context.json(
                    await readGroupDirectoryPage(dependencies, {
                        scope: toGroupStateRouteScope(context),
                        principalId: authSession?.clientId,
                        requesterSessionId: authSession?.sessionId ?? null,
                        query
                    })
                )
        );
    }
    catch (error) {
        return toGroupStateErrorResponse(context, error);
    }
}

async function readGroupDirectoryPage(
    dependencies: GroupStateRouteDependencies,
    request: ReadGroupDirectoryPageInput
): Promise<GroupDirectoryPage> {
    const snapshots = await dependencies.groupStateService.listSnapshots(request.scope);
    const nowEpochMs = dependencies.nowEpochMs();
    const listed = snapshots.filter((snapshot) =>
        isGroupStateRouteSnapshotDirectoryListed(snapshot, request.principalId, nowEpochMs)
    );
    const measurements = request.query.order === 'peer-rtt' && request.requesterSessionId !== null && listed.length > 0
        ? await readGroupDirectoryRttMeasurements(dependencies.rtcRttRepository, request.requesterSessionId)
        : [];
    const managed = listed.filter((snapshot) =>
        matchesGroupDirectoryQuery(snapshot, request.query) && readRoomLobbyPolicy(snapshot.group.metadata)
    );
    const lobbyOccupancy = managed.length ? await dependencies.readLobbyOccupancy(managed, nowEpochMs) : undefined;
    return computeGroupDirectoryPage(listed, {
        lobbyOccupancy,
        query: request.query,
        defaultMaxMembers: dependencies.groupDefaultMaxMembers,
        requesterSessionId: request.requesterSessionId,
        rttMeasurements: measurements,
        nowEpochMs
    });
}

async function readGroupDirectoryRttMeasurements(
    repository: GroupStateRouteDependencies['rtcRttRepository'],
    requesterSessionId: string
): Promise<readonly RttMeasurementInfo[]> {
    try {
        const entries = await repository.listMeasurementEntriesForEndpoints([requesterSessionId]);
        return entries.map((entry) => entry.value);
    }
    catch (caught) {
        const cause = toError(caught);
        throw isPostgresServerFailure(cause) ? cause : new GroupDirectoryLatencyReadError(cause);
    }
}

async function readGroupSnapshot(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<Response> {
    try {
        const groupId = context.req.param('groupId')!;
        const result = await readAuthorizedGroupSnapshot(
            {
                context,
                roomRef: { ...toGroupStateRouteScope(context), groupId },
                query: readGroupSnapshotPointQuery(new URL(context.req.raw.url).searchParams)
            },
            dependencies,
            authorization
        );
        if (result.status === 'not-found') {
            return context.json({ error: `Group not found: ${groupId}` }, 404);
        }
        if (result.status === 'floor-not-satisfied') {
            return context.json({
                error: 'Group state revision floor was not satisfied',
                code: 'state-revision-floor-not-satisfied'
            }, 409);
        }
        hydrateGroupSnapshots(dependencies, [result.snapshot]);
        writeGroupSnapshotHeaders(context, result.source, result.snapshot);

        return context.json(result.snapshot);
    }
    catch (error) {
        return toGroupStateErrorResponse(context, error);
    }
}

/** Whoever may read the room's snapshot may read its checkpoint, and nobody else. */
async function readRoomCheckpoint(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<Response> {
    try {
        const roomRef = { ...toGroupStateRouteScope(context), groupId: context.req.param('groupId')! };
        const result = await readAuthorizedGroupSnapshot({ context, roomRef, query: {} }, dependencies, authorization);
        if (result.status === 'not-found') {
            return context.json({ error: `Group not found: ${roomRef.groupId}` }, 404);
        }
        const stored = await dependencies.findGroupCheckpointEntry(roomRef);
        context.header('Cache-Control', 'private, no-store');
        return context.json({ checkpoint: stored?.value.checkpoint ?? null } satisfies RoomCheckpoint.Read);
    }
    catch (error) {
        return toGroupStateErrorResponse(context, error);
    }
}

/** A seated room guest, or an account the strict read rule admits; the snapshot is unauthorized until this returns. */
async function readAuthorizedGroupSnapshot(
    { context, roomRef, query }: ReadAuthorizedGroupSnapshotInput,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<StateSnapshotReadResult<GroupSnapshot>> {
    const guest = await readRoomGuestRequest(context.req, roomRef);
    const authSession = guest ? undefined : await authorization.readStrictAuthSession(context.req);
    const result = await dependencies.readGroupSnapshot(roomRef, {
        ...query,
        strictMode: guest !== undefined || authSession !== undefined
    });
    if (result.status === 'not-found') {
        return result;
    }
    if (guest) {
        if (
            !await availableGuestSnapshot(
                result.snapshot,
                dependencies.nowEpochMs(),
                dependencies.isTemporaryGroupAvailable
            )
        ) {
            throw authorizationDenied('Event access has ended.');
        }
        requireRoomGuestSeat({
            request: context.req,
            guest,
            snapshot: result.snapshot,
            nowEpochMs: dependencies.nowEpochMs()
        });
    }
    else {
        authorization.assertAuthenticatedCanReadGroupState(authSession, result.snapshot);
    }
    return result;
}

async function readGroupEventArray(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<Response> {
    try {
        const groupId = context.req.param('groupId')!;
        await authorization.assertCanReadGroupRef(context.req, {
            ...toGroupStateRouteScope(context),
            groupId
        });
        const ref = {
            ...toGroupStateRouteScope(context),
            groupId
        };
        const query = readStateEventListQuery(new URL(context.req.raw.url).searchParams);

        return context.json(
            await dependencies.groupStateService.listRecentEvents(ref, query)
        );
    }
    catch (error) {
        return toGroupStateErrorResponse(context, error);
    }
}

async function readGroupEventPage(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<Response> {
    try {
        const groupId = context.req.param('groupId')!;
        await authorization.assertCanReadGroupRef(context.req, {
            ...toGroupStateRouteScope(context),
            groupId
        });

        const query = readStateEventListQuery(new URL(context.req.raw.url).searchParams);
        const cutoffs = computeStateEventCutoffs(dependencies.stateEventRetention, dependencies.nowEpochMs());
        if (isStateEventCursorExpired(query, cutoffs)) {
            return toExpiredStateEventCursorResponse(context);
        }
        return context.json(
            await dependencies.groupStateService.listEventPage(
                { ...toGroupStateRouteScope(context), groupId },
                toKeptStateEventPageQuery(query, cutoffs)
            )
        );
    }
    catch (error) {
        return toGroupStateErrorResponse(context, error);
    }
}

function hydrateGroupSnapshots(
    dependencies: GroupStateRouteDependencies,
    snapshots: readonly GroupSnapshot[]
): void {
    const groups = snapshots.filter((snapshot) =>
        !isGroupSnapshotCausalRevisionCovered(dependencies.findStateSyncGroupSnapshot(snapshot.group), snapshot)
    );
    if (groups.length === 0) {
        return;
    }

    void dependencies.hydrateStateSyncSnapshotCaches({ groups })
        .catch((error) => console.warn('Failed to hydrate group state sync snapshot caches', error));
}
