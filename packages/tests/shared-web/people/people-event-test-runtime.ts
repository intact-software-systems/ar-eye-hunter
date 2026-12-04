import { vi } from 'vitest';

import type * as MiddlewareModule from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import type { StateSnapshots } from '@shared-web/browser/state-read/refresh-state-snapshots.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALBroadcastMessage, newALEventRoute } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { ClientEvent, ClientSnapshot } from '@shared/api/client-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { StateEventPage } from '@shared/api/state-event-types.ts';
import { toResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { OnInboxMessageCallback } from '@shared/services/queue-message-callbacks.ts';

import {
    createActiveClientSessionFixture,
    createClientSnapshotFixture,
    createGroupSnapshotFixture
} from '../authoritative-group-fixtures.ts';
import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';

export interface PeopleEventFixtureInput {
    readonly principalId: string;
    readonly eventId: string;
    readonly eventType: ClientEvent['eventType'];
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly snapshotVersion?: number;
    readonly occurredAtEpochMs?: number;
}

const rtcCaptureReceipt = await vi.hoisted(async () => (await import('../rtc/browser-rtc-capture-fixture.ts')).createBrowserRtcCaptureReceiptFixture());

const peopleEventMocks = await vi.hoisted(async () => {
    const { createDefaultApiMiddlewareTestDouble } = await import('../api-middleware-test-double.ts');
    const context = createDefaultApiMiddlewareTestDouble();

    return {
        wsInboxCallbacks: new Map<string, OnInboxMessageCallback>(),
        session: context.session,
        context,
        hydrateStateCache: vi.fn(async (): Promise<void> => undefined),
        initialiseMiddleware: vi.fn<typeof MiddlewareModule.initialiseMiddleware>(),
        listStateClientEvents: vi.fn(async (_principalId: string): Promise<ClientEvent[]> => []),
        listStateClientEventPage: vi.fn(
            async (_principalId: string): Promise<StateEventPage<ClientEvent>> => ({
                events: [],
                hasMore: false
            })
        ),
        refreshStateSnapshots: vi.fn(async (): Promise<StateSnapshots> => ({
            clients: [],
            groups: []
        })),
        findClientStateSnapshotByPrincipalId: vi.fn(() => undefined),
        getAllClientStateSnapshots: vi.fn(() => []),
        getAllClientCoMemberViews: vi.fn(() => []),
        findFirstGroupStateSnapshotRefSessionIdIsIn: vi.fn(() => undefined),
        findGroupStateSnapshotByRef: vi.fn(() => undefined),
        getAllGroupStateSnapshots: vi.fn(() => [])
    };
});

const { createInitialiseMiddlewareDouble } = await vi.hoisted(async () => await import('../connection/create-initialise-middleware-double.ts'));
vi.mock(import('@shared-web/browser/connection/initialise-browser-middleware.ts'), () => ({
    initialiseMiddleware: createInitialiseMiddlewareDouble(peopleEventMocks.initialiseMiddleware)
}));

vi.mock(import('@shared-web/browser/state-read/state-event-http-api.ts'), () => ({
    listStateClientEventPage: peopleEventMocks.listStateClientEventPage,
    listStateClientEvents: peopleEventMocks.listStateClientEvents,
    listStateGroupEventPage: vi.fn(),
    listStateGroupEvents: vi.fn()
}));

vi.mock(import('@shared-web/browser/state-read/refresh-state-snapshots.ts'), () => ({
    refreshStateSnapshots: peopleEventMocks.refreshStateSnapshots
}));

vi.mock(import('@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts'), () => ({
    browserStateCacheLifecycle: {
        hydrate: peopleEventMocks.hydrateStateCache,
        onChange: vi.fn(() => vi.fn()),
        initialise: vi.fn(),
        cancelSnapshotAssemblies: vi.fn(() => undefined)
    }
}));

vi.mock(import('@shared/api/auth.ts'), () => ({
    clearSession: vi.fn(),
    isLoggedIn: vi.fn(() => true),
    readSession: vi.fn(() => peopleEventMocks.session),
    writeSession: vi.fn()
}));

vi.mock(import('@shared/repository/client-state-snapshots-repository.ts'), () => ({
    findClientStateSnapshotByPrincipalId: peopleEventMocks.findClientStateSnapshotByPrincipalId,
    getAllClientStateSnapshots: peopleEventMocks.getAllClientStateSnapshots
}));

vi.mock(import('@shared-web/browser/state-cache/client-co-member-views-repository.ts'), () => ({
    getAllClientCoMemberViews: peopleEventMocks.getAllClientCoMemberViews
}));

vi.mock(import('@shared/repository/group-state-snapshots-repository.ts'), () => ({
    findFirstGroupStateSnapshotRefSessionIdIsIn: peopleEventMocks.findFirstGroupStateSnapshotRefSessionIdIsIn,
    findGroupStateSnapshotByRef: peopleEventMocks.findGroupStateSnapshotByRef,
    getAllGroupStateSnapshots: peopleEventMocks.getAllGroupStateSnapshots
}));

export function getPeopleEventMocks(): typeof peopleEventMocks {
    return peopleEventMocks;
}

export function resetPeopleEventTestRuntime(): void {
    vi.clearAllMocks();
    peopleEventMocks.wsInboxCallbacks.clear();
    peopleEventMocks.hydrateStateCache.mockResolvedValue(undefined);
    peopleEventMocks.initialiseMiddleware.mockResolvedValue({
        middleware: peopleEventMocks.context.middleware,
        rtcCaptureReceipt,
        serverClock: createDefaultBrowserServerClockFixture(),
        checkpoints: []
    });
    peopleEventMocks.listStateClientEvents.mockRejectedValue(new Error('client events not mocked'));
    peopleEventMocks.listStateClientEventPage.mockRejectedValue(
        new Error('client event page not mocked')
    );
    peopleEventMocks.refreshStateSnapshots.mockResolvedValue({ clients: [], groups: [] });
    const { webSocketQueueBox, webRtcConnectionService } = peopleEventMocks.context.middleware;
    vi.mocked(webSocketQueueBox.close).mockImplementation((code, reason) => {
        webSocketQueueBox.socket.close(code, reason);
        return Promise.resolve();
    });
    vi.mocked(webSocketQueueBox.onAnyInboxMessageDo).mockImplementation((id, callback) => {
        peopleEventMocks.wsInboxCallbacks.set(id, callback);
        return webSocketQueueBox;
    });
    vi.mocked(webSocketQueueBox.removeAnyInboxMessageCallback).mockImplementation(
        (id) => peopleEventMocks.wsInboxCallbacks.delete(id)
    );
    vi.mocked(webRtcConnectionService.onRtcPeerLifecycleDo).mockReturnValue(webRtcConnectionService);
}

export async function dispatchPeopleWsMessage(message: ALMessage): Promise<void> {
    const entry = toResourceEntry(message.payload.typeId, message);
    await Promise.all([...peopleEventMocks.wsInboxCallbacks.values()].map((callback) => callback.onMessage(message, entry)));
}

export function toPeopleEventMessage(event: ClientEvent) {
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'server-1',
            route: newALEventRoute(AppTopics.clientStateEvent, event.principalId, event.eventId),
            scope: 'all',
            typeId: AppTopics.clientStateEvent,
            resource: event
        }
    );
}

export function createPeopleEvent(
    input: PeopleEventFixtureInput
): ClientEvent {
    const { principalId, eventId, eventType } = input;
    return {
        applicationId: input.applicationId ?? 'app-1',
        workspaceId: input.workspaceId ?? 'workspace-1',
        principalId,
        eventId,
        eventType,
        clientInstanceId: `${principalId}-instance`,
        sessionId: `${principalId}-session`,
        snapshotVersion: input.snapshotVersion ?? 1,
        occurredAtEpochMs: input.occurredAtEpochMs ?? 1,
        actor: {
            kind: 'session',
            principalId,
            sessionId: `${principalId}-session`
        },
        reason: null,
        traceId: null,
        requestId: `request-${eventId}`,
        payload: {}
    };
}

export function createPeopleEventPage(
    events: readonly ClientEvent[],
    hasMore: boolean
): StateEventPage<ClientEvent> {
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

export function createPeopleSnapshot(principalId: string, sessionId: string): ClientSnapshot {
    const snapshot = createClientSnapshotFixture({
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        principalId
    });
    return {
        ...snapshot,
        activeSessions: [
            createActiveClientSessionFixture({
                applicationId: 'app-1',
                workspaceId: 'workspace-1',
                principalId,
                clientInstanceId: `${principalId}-instance`,
                sessionId
            })
        ],
        isOnline: true,
        activeSessionCount: 1,
        lastSeenAtEpochMs: 1
    };
}

export function createPeopleRoomSnapshot(
    groupId: string,
    sessionIds: readonly string[]
): GroupSnapshot {
    return createGroupSnapshotFixture({
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId,
        sessionIds
    });
}
