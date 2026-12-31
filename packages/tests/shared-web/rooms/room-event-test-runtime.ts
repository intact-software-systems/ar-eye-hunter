import { vi } from 'vitest';

import type * as MiddlewareModule from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALBroadcastMessage, newALEventRoute } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupStateDeltaEnvelope } from '@shared/api/group-state-delta.ts';
import type { GroupEvent } from '@shared/api/group-types.ts';
import type { StateEventPage } from '@shared/api/state-event-types.ts';
import { toResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { OnInboxMessageCallback } from '@shared/services/queue-message-callbacks.ts';

import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';
import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';

const rtcCaptureReceipt = await vi.hoisted(async () => (await import('../rtc/browser-rtc-capture-fixture.ts')).createBrowserRtcCaptureReceiptFixture());

type StateEventHttpApiModule = typeof import('@shared-web/browser/state-read/state-event-http-api.ts');

export interface RoomEventEnvelopeOptions {
    readonly omitGroup?: boolean;
    /** The group row the delta carries; absent, one the runtime makes up. */
    readonly group?: GroupStateDeltaEnvelope['group'];
}

export interface RoomEventFixtureInput {
    readonly groupId: string;
    readonly eventId: string;
    readonly eventType: GroupEvent['eventType'];
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly snapshotVersion?: number;
    readonly occurredAtEpochMs?: number;
}

const roomEventMocks = await vi.hoisted(async () => {
    const { createDefaultApiMiddlewareTestDouble } = await import('../api-middleware-test-double.ts');
    const context = createDefaultApiMiddlewareTestDouble();

    return {
        wsInboxCallbacks: new Map<string, OnInboxMessageCallback>(),
        session: context.session,
        context,
        hydrateStateCache: vi.fn(async (): Promise<void> => undefined),
        initialiseMiddleware: vi.fn<typeof MiddlewareModule.initialiseMiddleware>(),
        listStateGroupEvents: vi.fn(async (_groupId: string): Promise<GroupEvent[]> => []),
        listStateGroupEventPage: vi.fn<StateEventHttpApiModule['listStateGroupEventPage']>(
            async (): Promise<StateEventPage<GroupEvent>> => ({
                events: [],
                hasMore: false
            })
        ),
        findFirstGroupStateSnapshotRefSessionIdIsIn: vi.fn(() => undefined),
        findGroupStateSnapshotByRef: vi.fn(() => undefined),
        getAllGroupStateSnapshots: vi.fn(() => [])
    };
});

const { createInitialiseMiddlewareDouble } = await vi.hoisted(async () => await import('../connection/create-initialise-middleware-double.ts'));
vi.mock(import('@shared-web/browser/connection/initialise-browser-middleware.ts'), () => ({
    initialiseMiddleware: createInitialiseMiddlewareDouble(roomEventMocks.initialiseMiddleware)
}));

vi.mock(import('@shared-web/browser/state-read/state-event-http-api.ts'), (): Partial<StateEventHttpApiModule> => ({
    listStateClientEventPage: vi.fn(),
    listStateClientEvents: vi.fn(),
    listStateGroupEventPage: roomEventMocks.listStateGroupEventPage,
    listStateGroupEvents: roomEventMocks.listStateGroupEvents
}));

vi.mock(import('@shared-web/browser/state-read/refresh-state-snapshots.ts'), () => ({
    refreshStateSnapshots: vi.fn(async () => ({ clients: [], groups: [] }))
}));

vi.mock(import('@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts'), () => ({
    browserStateCacheLifecycle: {
        hydrate: roomEventMocks.hydrateStateCache,
        onChange: vi.fn(() => vi.fn()),
        initialise: vi.fn(),
        cancelSnapshotAssemblies: vi.fn(() => undefined)
    }
}));

vi.mock(import('@shared/api/auth.ts'), () => ({
    clearSession: vi.fn(),
    isLoggedIn: vi.fn(() => true),
    readSession: vi.fn(() => roomEventMocks.session),
    writeSession: vi.fn()
}));

vi.mock(import('@shared/repository/client-state-snapshots-repository.ts'), () => ({
    findClientStateSnapshotByPrincipalId: vi.fn(),
    getAllClientStateSnapshots: vi.fn(() => [])
}));

vi.mock(import('@shared-web/browser/state-cache/client-co-member-views-repository.ts'), () => ({
    getAllClientCoMemberViews: vi.fn(() => [])
}));

vi.mock(import('@shared/repository/group-state-snapshots-repository.ts'), () => ({
    findFirstGroupStateSnapshotRefSessionIdIsIn: roomEventMocks.findFirstGroupStateSnapshotRefSessionIdIsIn,
    findGroupStateSnapshotByRef: roomEventMocks.findGroupStateSnapshotByRef,
    getAllGroupStateSnapshots: roomEventMocks.getAllGroupStateSnapshots
}));

export function getRoomEventMocks(): typeof roomEventMocks {
    return roomEventMocks;
}

export function resetRoomEventTestRuntime(): void {
    vi.clearAllMocks();
    roomEventMocks.wsInboxCallbacks.clear();
    roomEventMocks.hydrateStateCache.mockResolvedValue(undefined);
    roomEventMocks.initialiseMiddleware.mockResolvedValue({
        middleware: roomEventMocks.context.middleware,
        rtcCaptureReceipt,
        serverClock: createDefaultBrowserServerClockFixture(),
        checkpoints: []
    });
    roomEventMocks.listStateGroupEvents.mockRejectedValue(new Error('group events not mocked'));
    roomEventMocks.listStateGroupEventPage.mockRejectedValue(
        new Error('group event page not mocked')
    );
    const { webSocketQueueBox, webRtcConnectionService } = roomEventMocks.context.middleware;
    vi.mocked(webSocketQueueBox.close).mockImplementation((code, reason) => {
        webSocketQueueBox.socket.close(code, reason);
        return Promise.resolve();
    });
    vi.mocked(webSocketQueueBox.onAnyInboxMessageDo).mockImplementation((id, callback) => {
        roomEventMocks.wsInboxCallbacks.set(id, callback);
        return webSocketQueueBox;
    });
    vi.mocked(webSocketQueueBox.removeAnyInboxMessageCallback).mockImplementation(
        (id) => roomEventMocks.wsInboxCallbacks.delete(id)
    );
    vi.mocked(webRtcConnectionService.onRtcPeerLifecycleDo).mockReturnValue(webRtcConnectionService);
}

export async function dispatchRoomWsMessage(message: ALMessage): Promise<void> {
    const entry = toResourceEntry(message.payload.typeId, message);
    await Promise.all([...roomEventMocks.wsInboxCallbacks.values()].map((callback) => callback.onMessage(message, entry)));
}

export function toRoomEventEnvelopeMessage(
    event: GroupEvent,
    options: RoomEventEnvelopeOptions = {}
) {
    const snapshot = createGroupSnapshotFixture({
        applicationId: event.applicationId,
        workspaceId: event.workspaceId,
        groupId: event.groupId,
        sessionIds: ['session-1']
    });
    const envelope: GroupStateDeltaEnvelope = {
        event,
        predecessorCausalRevision: { groupRevision: 1, presenceRevision: 0 },
        resultingCausalRevision: event.causalRevision,
        members: [],
        removedMemberPrincipalIds: [],
        sessions: [],
        removedSessionIds: [],
        activeSessionIds: snapshot.activeSessions.map((session) => session.sessionId),
        group: options.group ?? snapshot.group,
        memberCount: snapshot.memberCount,
        onlineMemberCount: snapshot.onlineMemberCount,
        audienceSessionIds: [],
        publicationGrants: [],
        removedPublicationGrantPrincipalIds: []
    };
    const payload = options.omitGroup
        ? omitGroupFromEnvelope(envelope)
        : envelope;
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'server-1',
            route: newALEventRoute(AppTopics.groupStateEvent, event.groupId, event.eventId),
            scope: 'all',
            typeId: AppTopics.groupStateEvent,
            resource: payload
        }
    );
}

function omitGroupFromEnvelope(
    envelope: GroupStateDeltaEnvelope
): Omit<GroupStateDeltaEnvelope, 'group'> {
    const { group: _group, ...incompleteEnvelope } = envelope;
    return incompleteEnvelope;
}

export function createRoomEvent(
    input: RoomEventFixtureInput
): GroupEvent {
    const { groupId, eventId, eventType } = input;
    return {
        applicationId: input.applicationId ?? 'app-1',
        workspaceId: input.workspaceId ?? 'workspace-1',
        groupId,
        eventId,
        eventType,
        snapshotVersion: input.snapshotVersion ?? 1,
        causalRevision: { groupRevision: 1, presenceRevision: 1 },
        occurredAtEpochMs: input.occurredAtEpochMs ?? 1,
        actor: { kind: 'session', principalId: 'alice', sessionId: 'session-1' },
        reason: null,
        traceId: null,
        requestId: `request-${eventId}`,
        payload: {}
    };
}

export function createRoomEventPage(
    events: readonly GroupEvent[],
    hasMore: boolean
): StateEventPage<GroupEvent> {
    const last = events.at(-1);
    return {
        events,
        nextCursor: last
            ? {
                snapshotVersion: last.snapshotVersion,
                occurredAtEpochMs: last.occurredAtEpochMs,
                eventId: last.eventId
            }
            : undefined,
        hasMore
    };
}
