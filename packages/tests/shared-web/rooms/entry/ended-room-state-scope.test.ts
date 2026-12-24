import {
    afterEach,
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import { browserStateCacheLifecycle } from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import { newALBroadcastMessage, newALEventRoute, newALRoute, newALUntargetedMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { toResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { WebSocketClientCallbacks } from '@shared/websocket/json-web-socket-client.ts';

import { configureTestCacheRepositories } from '../../../configure-test-cache-repositories.ts';
import { createGroupSnapshotFixture } from '../../authoritative-group-fixtures.ts';
import { installFakeBroadcastChannelPerTest } from '../../data/rallar-data-test-runtime.ts';
import {
    createGroupStateDeltaEnvelope,
    createWebRtcGroupManager,
    groupSnapshotResponse,
    withGroupCausalRevision
} from '../../state-cache/browser-state-cache-lifecycle-fixtures.ts';

const connection = await vi.hoisted(async () => {
    const { createDefaultApiMiddlewareTestDouble } = await import('../../api-middleware-test-double.ts');
    const { createBrowserRtcCaptureReceiptFixture } = await import('../../rtc/browser-rtc-capture-fixture.ts');
    return { context: createDefaultApiMiddlewareTestDouble(), rtcCaptureReceipt: createBrowserRtcCaptureReceiptFixture() };
});
const { context } = connection;

vi.mock(import('@shared-web/browser/connection/initialise-browser-middleware.ts'), async () => {
    const { createInitialiseMiddlewareDouble } = await import('../../connection/create-initialise-middleware-double.ts');
    const { createDefaultBrowserServerClockFixture } = await import('../../connection/browser-server-clock-fixture.ts');
    const { middleware } = connection.context;
    const { rtcCaptureReceipt } = connection;
    return {
        initialiseMiddleware: createInitialiseMiddlewareDouble(async () => ({
            middleware,
            rtcCaptureReceipt,
            serverClock: createDefaultBrowserServerClockFixture(),
            checkpoints: []
        }))
    };
});

vi.mock(import('@shared/api/auth.ts'), () => ({
    clearSession: vi.fn(),
    isLoggedIn: vi.fn(() => true),
    readSession: vi.fn(() => connection.context.session),
    writeSession: vi.fn()
}));

vi.mock(import('@shared-web/browser/composition/create-default-publication-key-store.ts'), async () => {
    const { createPagePublicationKeyStore, InMemoryDurablePublicationKeyStore } = await import(
        '../../../shared/signature/publication-key-store-fixtures.ts'
    );
    const store = createPagePublicationKeyStore({ durable: new InMemoryDurablePublicationKeyStore() });
    return { createDefaultPublicationKeyStore: () => store };
});

const lobby = createRoom('workspace-2', 'lobby');
const game = createRoom('workspace-1', 'game');

installFakeBroadcastChannelPerTest();

beforeEach(() => {
    configureTestCacheRepositories();
    configureApiClient({ apiBaseUrl: '' });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it('keeps taking the state of the room it is in after a room of another workspace ended', { timeout: 20_000 }, async () => {
    const served = new Map([lobby, game].map((room) => [room.group.groupId, room]));
    vi.stubGlobal('fetch', async (url: RequestInfo | URL) => groupSnapshotResponse(served.get(/\/groups\/([^/?]+)/.exec(String(url))![1])!));
    const { page, receiveState } = await openPage();
    await page.rooms.acceptInvite(lobby.group);
    await page.rooms.acceptInvite(game.group);
    const ended: string[] = [];
    onTestFinished(page.rooms.onPresenceRestore((event) => void ended.push(`${event.roomRef.groupId} ${event.status}`)));

    served.set('lobby', toArchived(lobby));
    await announceLobbyAccess();
    await vi.waitFor(() => expect(ended).toEqual(['lobby ended']));
    await vi.waitFor(() => expect(page.rooms.state().rooms.map((room) => room.roomId)).toEqual(['game']));

    const next = withGroupCausalRevision(game, {
        groupRevision: game.causalRevision.groupRevision + 1,
        presenceRevision: game.causalRevision.presenceRevision
    });
    await receiveState(newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server',
        route: newALEventRoute(AppTopics.groupStateEvent, 'game', 'next'),
        scope: 'all',
        typeId: AppTopics.groupStateEvent,
        resource: createGroupStateDeltaEnvelope(next, game.causalRevision)
    }));

    expect(page.rooms.state().rooms[0].snapshot.causalRevision).toEqual(next.causalRevision);
});

function createRoom(workspaceId: string, groupId: string): GroupSnapshot {
    const room = createGroupSnapshotFixture({ applicationId: 'app-1', workspaceId, groupId, sessionIds: ['session-1'] });
    const { clientId } = context.session;
    return {
        ...room,
        group: { ...room.group, ownerPrincipalId: clientId },
        members: room.members.map((member) => ({ ...member, principalId: clientId })),
        activeSessions: room.activeSessions.map((row) => ({
            ...row,
            principalId: clientId,
            connectionGenerationId: 'ws-generation-session-1',
            expiresAtEpochMs: Date.now() + 60_000
        }))
    };
}

/** A connected page whose real state cache takes what `receiveState` hands it, as from its socket. */
async function openPage(): Promise<Readonly<{ page: RallarFacade; receiveState: (message: ALMessage) => Promise<void>; }>> {
    const { middleware, session } = context;
    Object.assign(middleware.webRtcGroupManager, createWebRtcGroupManager());
    const callbacks: WebSocketClientCallbacks[] = [];
    vi.spyOn(middleware.webSocketQueueBox.socket, 'onWebsocketCallbacksDo').mockImplementation((_id, added) => {
        callbacks.push(added);
        return middleware.webSocketQueueBox.socket;
    });
    const received = Promise.withResolvers<(message: ALMessage) => Promise<void>>();
    browserStateCacheLifecycle.initialise({
        inbox: {
            onAllInboxMessagesDo: ({ onMessage }) =>
                received.resolve(async (message) => await onMessage(message, toResourceEntry(message.payload.typeId, message)))
        },
        webRtcGroupManager: middleware.webRtcGroupManager,
        clientData: { clientId: session.clientId, sessionId: session.sessionId, isOnline: true },
        groupStateDiagnostics: middleware.groupStateDiagnostics
    });
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const page = createRallarFacade();
    onTestFinished(async () => await page.disconnect());
    await page.connect();
    callbacks.forEach((added) => added.onOpen?.(new Event('open')));
    return { page, receiveState: await received.promise };
}

async function announceLobbyAccess(): Promise<void> {
    const { applicationId, workspaceId, groupId } = lobby.group;
    const scope = { applicationId, workspaceId };
    const principalId = context.session.clientId;
    const topic = AppTopics.viewInvalidated;
    const message: ALMessage = {
        ...newALUntargetedMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route: newALRoute(topic, principalId, 'change-1'),
            typeId: topic,
            resource: { version: 1, resource: 'room-access', scope, groupId, principalId, changeId: 'change-1' }
        }),
        targets: { mode: 'broadcast', scope: 'principal', principalRef: { ...scope, principalId } }
    };
    const inbox = vi.mocked(context.middleware.webSocketQueueBox.onAnyInboxMessageDo).mock.calls.at(-1)![1];
    await inbox.onMessage(message, toResourceEntry(topic, message));
}

function toArchived(room: GroupSnapshot): GroupSnapshot {
    const { status: _active, archived: _archived, deleted: _deleted, ...group } = room.group;
    const groupRevision = room.causalRevision.groupRevision + 1;
    return {
        ...room,
        onlineMemberCount: 0,
        activeSessions: [],
        causalRevision: { ...room.causalRevision, groupRevision },
        group: { ...group, snapshotVersion: groupRevision, status: 'archived', archived: group.created, deleted: null }
    };
}
