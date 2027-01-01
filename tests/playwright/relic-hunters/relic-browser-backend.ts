import {
    expect,
    type Page,
    type Route,
    type WebSocketRoute
} from '@playwright/test';
import { toALJsonText } from '@shared-test/shared/to-al-json-text.ts';
import { replyToSocketClockRequest } from '@shared/websocket/socket-clock.ts';

import {
    newALBroadcastMessage,
    newALPrincipalBroadcastMessage,
    newALRoute,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodeALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { newALReplyMessage } from '@shared/al-contracts/reply/new-al-reply-message.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import type { GroupTopologyManagementView } from '@shared/api/graph-topology-management-types.ts';
import type { GroupSessionPage } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { MatchmakingSnapshot } from '@shared/api/matchmaking/matchmaking-snapshot.ts';
import type { PartyView } from '@shared/api/parties/party-view.ts';
import type { ConnectGroupPresenceSessionRequest } from '@shared/api/state-types.ts';
import type { TournamentCatalogPage } from '@shared/api/tournaments/tournament-catalog.ts';
import {
    createRallarAiJsonResult,
    createRallarAiMockProvider,
    type RallarAiJsonRequest
} from '@shared/rallar-ai/mod.ts';
import {
    computeRelicPlanningAiSuggestion,
    decodeRelicPlanningAiContext,
    isRelicCommand,
    RELIC_TYPES,
    type RelicCommand,
    type RelicHunterEvent,
    type RelicPlanningAiSuggestion,
    type RelicPublicSnapshot
} from '../../../packages/relic-hunters/mod.ts';
import {
    createActiveClientInstanceFixture,
    createActiveClientSessionFixture,
    createActiveGroupMemberFixture,
    createActiveGroupPresenceSessionFixture,
    createClientSnapshotFixture,
    createGroupSnapshotFixture
} from '../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { NO_DECLARATIONS } from '../../../packages/tests/shared/api/ws-topic-policy/ws-topic-policy-messages.ts';
import { createEmptyRelicSnapshot, createRelicSnapshotWithPlayers } from './relic-browser-snapshots.ts';

export const session = {
    clientId: 'alice-client',
    accessToken: 'alice-token',
    username: 'alice',
    sessionId: 'alice-session',
    expiresAtEpochMs: Date.now() + 3_600_000
};

/** The link to the room `createGroupSnapshot` lists. A page sends into a room only once it entered it on its own connection. */
export const RELIC_ROOM_LINK =
    '/#rallar-room?applicationId=rallar-server&workspaceId=default&groupId=room-1&participation=player';

export async function initBrowserTestTransport(page: Page): Promise<void> {
    await page.addInitScript(() => window.localStorage.removeItem('relic.sceneNext.cameraMode'));
}

/** Opens the expedition's room link and registers. */
export async function enterRelicExpedition(page: Page): Promise<void> {
    await initBrowserTestTransport(page);
    await page.goto(RELIC_ROOM_LINK);
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel('Username', { exact: true }).fill('alice');
    await page.getByLabel('Display name', { exact: true }).fill('Alice');
    await page.getByLabel('Password', { exact: true }).fill('test-only-password');
    await page.getByRole('button', { name: 'Create Hunter' }).click();
    await expect(page.getByRole('button', { name: /^Relic Hunters Expedition/ })).toBeDisabled({ timeout: 30_000 });
}

export async function restoreAuthenticatedSession(page: Page): Promise<void> {
    await page.addInitScript((storedSession) => {
        window.localStorage.setItem(
            'auth.session',
            JSON.stringify({
                ...storedSession,
                expiresAtEpochMs: Date.now() + 3_600_000
            })
        );
    }, session);
}

export async function startRelicBrowserBackend(
    page: Page,
    options: RelicBrowserBackend.Options
): Promise<Pick<RelicBrowserBackend, 'publishSnapshot'>> {
    const backend = new RelicBrowserBackend(options);
    await page.route('http://127.0.0.1:5175/api/**', (route) => backend.respond(route));
    await page.routeWebSocket('**/api/ws/**', (socket) => backend.connect(socket));
    return backend;
}

namespace RelicBrowserBackend {
    export interface Options {
        readonly wsUrls?: string[];
        readonly receivedFrames?: ALMessage[];
        readonly commandRefusal?: string;
        readonly rooms?: readonly GroupSnapshot[];
        readonly relicSnapshot?: RelicPublicSnapshot;
        readonly commandSnapshot?: RelicPublicSnapshot;
        readonly commandSnapshots?: readonly RelicPublicSnapshot[];
        readonly commandResponse?: (command: RelicCommand) => RelicPublicSnapshot;
        readonly requests?: string[];
        readonly commandBodies?: RelicCommand[];
        /**
         * Absent, the server admits a planning request and never replies; present, it replies with the deterministic
         * companion's suggestion under this headline.
         */
        readonly planningReplyHeadline?: string;
        readonly planningReplies?: RelicPlanningAiSuggestion[];
    }
}

class RelicBrowserBackend {
    private readonly options: RelicBrowserBackend.Options;
    private rooms: readonly GroupSnapshot[];
    private snapshot: RelicPublicSnapshot;
    private commandIndex = 0;
    private readonly client = createClientSnapshot();
    private readonly sockets = new Set<WebSocketRoute>();

    constructor(options: RelicBrowserBackend.Options) {
        this.options = options;
        this.rooms = options.rooms ?? [];
        this.snapshot = options.relicSnapshot ?? createRelicSnapshotWithPlayers(1);
    }

    connect(socket: WebSocketRoute): void {
        this.sockets.add(socket);
        this.options.wsUrls?.push(socket.url());
        socket.onMessage((serialized) => this.respondWsCommand(socket, String(serialized)));
    }

    private respondWsCommand(socket: WebSocketRoute, serialized: string): void {
        const clockReply = replyToSocketClockRequest(
            serialized,
            { serverPeerId: 'default-qbox-server', build: null },
            Date.now
        );
        if (clockReply !== undefined) {
            socket.send(clockReply);
            return;
        }
        const message = decodeALMessage(toALJsonText(serialized)).right;
        if (!message) {
            return;
        }
        this.options.receivedFrames?.push(message);
        if (message.payload.typeId === RELIC_TYPES.aiPlanningRequest) {
            this.respondPlanningRequest(socket, message);
            return;
        }
        if (message.payload.typeId !== 'relic.command.v1') {
            return;
        }
        const command = JSON.parse(message.payload.resource);
        if (!isRelicCommand(command)) {
            throw new Error('Browser sent an invalid expedition command');
        }
        if (this.options.commandRefusal !== undefined) {
            socket.send(toServerAckFrame(message));
            socket.send(toHunterRefusalFrame(command, this.options.commandRefusal));
            return;
        }
        this.acceptCommand(command);
        socket.send(toServerAckFrame(message));
        socket.send(toSnapshotFrame(this.snapshot));
    }

    /** As the Relic server's planning topic does: a reply to the asking session alone, under the request's correlation. */
    private respondPlanningRequest(socket: WebSocketRoute, message: ALMessage): void {
        socket.send(toServerAckFrame(message));
        if (this.options.planningReplyHeadline === undefined) {
            return;
        }
        const request: RallarAiJsonRequest = JSON.parse(message.payload.resource);
        const context = decodeRelicPlanningAiContext(request.context).right;
        if (context === undefined) {
            throw new Error('Browser sent a planning request with an undecodable context');
        }
        const suggestion = {
            ...computeRelicPlanningAiSuggestion(context),
            headline: this.options.planningReplyHeadline
        };
        this.options.planningReplies?.push(suggestion);
        const result = createRallarAiJsonResult({
            request,
            provider: createRallarAiMockProvider({ providerId: 'relic-planning-deterministic' }),
            value: suggestion
        });
        socket.send(JSON.stringify(newALReplyMessage(message, {
            senderId: 'default-qbox-server',
            typeId: RELIC_TYPES.aiPlanningReply,
            payload: result
        })));
    }

    publishSnapshot(snapshot: RelicPublicSnapshot): void {
        this.snapshot = snapshot;
        for (const socket of this.sockets) {
            socket.send(toSnapshotFrame(snapshot));
        }
    }

    private acceptCommand(command: RelicCommand): void {
        this.options.commandBodies?.push(command);
        this.snapshot = this.options.commandResponse?.(command) ??
            this.options.commandSnapshots?.[this.commandIndex] ??
            this.options.commandSnapshot ?? createRelicSnapshotWithPlayers(1);
        this.commandIndex += 1;
    }

    async respond(route: Route): Promise<void> {
        const path = new URL(route.request().url()).pathname;
        this.options.requests?.push(`${route.request().method()} ${path}`);
        if (path.startsWith('/api/relic/')) {
            await this.respondExpedition(route, path);
        }
        else if (
            path === '/api/matchmaking/apps/rallar-server/workspaces/default' && route.request().method() === 'GET'
        ) {
            await route.fulfill({
                json: {
                    scope: { applicationId: 'rallar-server', workspaceId: 'default' },
                    principalId: session.clientId,
                    observedAtEpochMs: Date.now(),
                    state: { status: 'idle' }
                } satisfies MatchmakingSnapshot
            });
        }
        else if (path === '/api/parties/apps/rallar-server/workspaces/default' && route.request().method() === 'GET') {
            await route.fulfill({
                json: {
                    scope: { applicationId: 'rallar-server', workspaceId: 'default' },
                    principalId: session.clientId,
                    observedAtEpochMs: Date.now(),
                    maxMembers: 2,
                    party: null,
                    invitations: []
                } satisfies PartyView
            });
        }
        else if (
            path === '/api/tournaments/apps/rallar-server/workspaces/default/catalog' &&
            route.request().method() === 'GET'
        ) {
            await this.respondTournamentCatalog(route);
        }
        else if (path === '/api/time' && route.request().method() === 'GET') {
            await route.fulfill({
                headers: { 'cache-control': 'no-store' },
                json: { serverPeerId: 'default-qbox-server', serverNowEpochMs: Date.now(), build: null }
            });
        }
        else if (path.startsWith('/api/state/')) {
            await this.respondPlatformState(route, path);
        }
        else {
            await this.respondAuthentication(route, path);
        }
    }

    private async respondTournamentCatalog(route: Route): Promise<void> {
        const url = new URL(route.request().url());
        await route.fulfill({
            json: {
                scope: { applicationId: 'rallar-server', workspaceId: 'default' },
                principalId: session.clientId,
                view: url.searchParams.get('view') === 'mine' ? 'mine' : 'public',
                observedAtEpochMs: Date.now(),
                entries: [],
                nextCursor: null
            } satisfies TournamentCatalogPage
        });
    }

    private async respondExpedition(route: Route, path: string): Promise<void> {
        if (path === '/api/relic/games/room-1' && route.request().method() === 'GET') {
            await route.fulfill({ json: this.snapshot });
            return;
        }
        const mutation = /^\/api\/relic\/games\/room-1\/(commands|reset)\/requests\/([0-9a-f-]{36})$/.exec(path);
        if (!mutation || route.request().method() !== 'POST') {
            await route.fulfill({ status: 404, json: { error: 'Unknown expedition operation' } });
            return;
        }
        if (mutation[1] === 'reset') {
            this.snapshot = createEmptyRelicSnapshot();
        }
        else {
            const command = route.request().postDataJSON();
            if (!isRelicCommand(command)) {
                await route.fulfill({ status: 400, json: { error: 'Invalid command' } });
                return;
            }
            this.acceptCommand(command);
        }
        await route.fulfill({ json: this.snapshot });
    }

    private async respondPlatformState(route: Route, path: string): Promise<void> {
        if (path.endsWith('/topology')) {
            await route.fulfill({ json: createEmptyTopology() });
        }
        else if (path.endsWith('/clients') && route.request().method() === 'GET') {
            await route.fulfill({ json: [this.client] });
        }
        else if (/\/groups\/requests\/[^/]+$/.test(path) && route.request().method() === 'POST') {
            const created = createGroupSnapshot({ onlineMemberCount: 1 });
            this.rooms = [created];
            await route.fulfill({ status: 201, json: created });
        }
        else if (path.endsWith('/group-moves') && route.request().method() === 'GET') {
            await route.fulfill({ json: [] });
        }
        else if (path.endsWith('/group-sessions') && route.request().method() === 'GET') {
            await route.fulfill({ json: { sessions: [], nextKey: null } satisfies GroupSessionPage });
        }
        else if (path.endsWith('/groups') && route.request().method() === 'GET') {
            await route.fulfill({ json: this.rooms });
        }
        else if (path.includes('/groups/')) {
            const previous = this.rooms[0] ?? createGroupSnapshot({ onlineMemberCount: 1 });
            const room = route.request().method() === 'PUT' && path.includes(`/sessions/${session.sessionId}/requests/`)
                ? connectRelicBrowserPresence(previous, route.request().postDataJSON())
                : previous;
            this.rooms = [room];
            await route.fulfill({
                headers: {
                    'rallar-state-source': 'durable',
                    'cache-control': 'no-store',
                    'rallar-group-revision': String(room.causalRevision.groupRevision),
                    'rallar-presence-revision': String(room.causalRevision.presenceRevision)
                },
                json: room
            });
        }
        else if (path.includes('/clients/')) {
            await route.fulfill({
                headers: {
                    'rallar-state-source': 'durable',
                    'cache-control': 'no-store',
                    'rallar-state-revision': String(this.client.stateRevision)
                },
                json: this.client
            });
        }
        else {
            await route.fulfill({ status: 404, json: { error: 'Unknown platform operation' } });
        }
    }

    private async respondAuthentication(route: Route, path: string): Promise<void> {
        if (path === '/api/config') {
            await route.fulfill({
                json: {
                    apiBaseUrl: 'http://127.0.0.1:5175',
                    wsBaseUrl: 'ws://127.0.0.1:5175',
                    endpoints: { createWs: '/api/ws/:id' },
                    serverPeerId: 'default-qbox-server',
                    rtcReplacedLayoutOverlapMs: 15_000,
                    wsTopicPolicy: NO_DECLARATIONS
                }
            });
        }
        else if (path.startsWith('/api/auth/register/requests/')) {
            expect(route.request().postDataJSON()).not.toHaveProperty('requestId');
            await route.fulfill({
                status: 201,
                json: {
                    clientId: session.clientId,
                    username: session.username,
                    displayName: 'Alice',
                    registeredAtEpochMs: Date.now()
                }
            });
        }
        else if (path.startsWith('/api/auth/login/requests/')) {
            expect(route.request().postDataJSON()).not.toHaveProperty('requestId');
            await route.fulfill({ json: session });
        }
        else if (path.startsWith('/api/auth/ws-ticket/requests/')) {
            await route.fulfill({
                json: {
                    ticket: 'test-ticket',
                    sessionId: session.sessionId,
                    expiresAtEpochMs: Date.now() + 60_000
                }
            });
        }
        else if (path === '/api/webrtc/ice') {
            await route.fulfill({ json: { iceServers: [], expiresAtEpochMs: Date.now() + 60_000 } });
        }
        else {
            await route.fulfill({ status: 404, json: { error: 'Unknown API operation' } });
        }
    }
}

function createClientSnapshot(): ClientSnapshot {
    const now = Date.now();
    const instanceRef = {
        applicationId: 'rallar-server',
        workspaceId: 'default',
        principalId: session.clientId,
        clientInstanceId: session.clientId
    };
    const snapshot = createClientSnapshotFixture(instanceRef);
    return {
        ...snapshot,
        stateRevision: 1,
        principal: { ...snapshot.principal, username: session.username, displayName: 'Alice' },
        instances: [createActiveClientInstanceFixture(instanceRef)],
        activeSessions: [
            {
                ...createActiveClientSessionFixture({ ...instanceRef, sessionId: session.sessionId }),
                connectionId: `generation-${session.sessionId}`,
                lastHeartbeatAtEpochMs: now,
                expiresAtEpochMs: now + 60_000
            }
        ],
        isOnline: true,
        activeSessionCount: 1,
        lastSeenAtEpochMs: now
    };
}

function connectRelicBrowserPresence(room: GroupSnapshot, request: ConnectGroupPresenceSessionRequest): GroupSnapshot {
    const presenceRevision = room.causalRevision.presenceRevision + 1;
    return {
        ...room,
        causalRevision: { ...room.causalRevision, presenceRevision },
        group: { ...room.group, presenceVersion: presenceRevision },
        activeSessions: room.activeSessions.map((row) =>
            row.sessionId === session.sessionId
                ? {
                    ...row,
                    principalId: request.principalId,
                    generationId: request.generationId,
                    connectionGenerationId: request.connectionGenerationId,
                    publicationKey: request.publicationKey,
                    expiresAtEpochMs: request.expiresAtEpochMs ?? row.expiresAtEpochMs
                }
                : row
        )
    };
}

export function createGroupSnapshot(
    options: Readonly<{ onlineMemberCount: number; }>
): GroupSnapshot {
    const now = Date.now();
    const scope = { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'room-1' };
    const principalIds = [
        session.clientId,
        ...Array.from({ length: Math.max(0, options.onlineMemberCount - 1) }, (_, index) => `hunter-${index + 2}`)
    ];
    const onlinePrincipalIds = principalIds.slice(0, options.onlineMemberCount);
    const snapshot = createGroupSnapshotFixture({ ...scope, sessionIds: [] });
    const groupRevision = 1;
    return {
        ...snapshot,
        causalRevision: { groupRevision, presenceRevision: onlinePrincipalIds.length },
        group: {
            ...snapshot.group,
            snapshotVersion: groupRevision,
            slug: 'relic-hunters-expedition',
            displayName: 'Relic Hunters Expedition',
            joinMode: 'invite-only',
            activeMemberCount: principalIds.length,
            ownerPrincipalId: session.clientId,
            presenceVersion: onlinePrincipalIds.length,
            formationElectorate: principalIds
        },
        members: principalIds.map((principalId) =>
            createActiveGroupMemberFixture({
                ...scope,
                principalId,
                role: principalId === session.clientId ? 'owner' : 'member',
                actorPrincipalId: session.clientId
            })
        ),
        activeSessions: onlinePrincipalIds.map((principalId) => ({
            ...createActiveGroupPresenceSessionFixture({
                ...scope,
                principalId,
                sessionId: principalId === session.clientId ? session.sessionId : `${principalId}-session`
            }),
            connectedAtEpochMs: now,
            lastHeartbeatAtEpochMs: now,
            expiresAtEpochMs: now + 60_000
        })),
        memberCount: principalIds.length,
        onlineMemberCount: onlinePrincipalIds.length
    };
}

function toServerAckFrame(command: ALMessage): string {
    return JSON.stringify(newALAckControlMessage(
        {
            v: 4,
            msgId: `ack-${command.id.msgId}`,
            ts: Date.now(),
            senderId: 'default-qbox-server',
            traceId: 'trace-relic-browser-backend'
        },
        {
            ackedMsgId: command.id.msgId,
            fromPeerId: 'default-qbox-server',
            toPeerId: command.id.senderId,
            originPeerId: command.id.senderId,
            logicalRecipientPeerId: 'default-qbox-server',
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: Date.now(),
            proof: null
        }
    ));
}

/** The applied snapshot as the Relic server publishes it (`toRelicPublicSnapshotMessage`): `receiver`, at-least-once. */
function toSnapshotFrame(snapshot: RelicPublicSnapshot): string {
    const roomId = String(snapshot.roomId);
    return JSON.stringify(newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'default-qbox-server',
            route: newALRoute('room.relic.snapshot', roomId, `${String(snapshot.gameId)}:${String(snapshot.round)}`),
            scope: 'room',
            typeId: 'relic.snapshot.v1',
            resource: { protocolVersion: snapshot.protocolVersion, gameId: snapshot.gameId, snapshot },
            options: {
                groupRef: {
                    applicationId: 'rallar-server',
                    workspaceId: 'default',
                    groupId: roomId
                },
                reliability: 'at-least-once',
                ack: 'receiver',
                ttlMs: 15_000
            }
        }
    ));
}

function createEmptyTopology(): GroupTopologyManagementView {
    const groupRef = { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'room-1' };
    const defaults: GroupTopologyManagementView['config']['effective'] = {
        topologyKind: 'auto',
        degreeLimit: 5,
        treeMinSize: 3,
        meshMinSize: 8,
        meshParamK: 2
    };
    return {
        groupRef,
        overlayId: toScopedOverlayId(groupRef),
        snapshot: null,
        acceptedSnapshot: null,
        config: { serverDefaults: defaults, durable: null, temporary: null, requestOptions: null, effective: defaults },
        kindFallback: null,
        pending: null
    };
}

function toHunterRefusalFrame(command: RelicCommand, text: string): string {
    const event: RelicHunterEvent = {
        protocolVersion: command.protocolVersion,
        gameId: command.gameId,
        principalId: session.clientId,
        playerId: session.sessionId,
        kind: 'command-refused',
        completedGameId: null,
        command: command.kind,
        text
    };
    return JSON.stringify(newALPrincipalBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'default-qbox-server',
            route: newALRoute('room.relic.hunter', command.gameId, `refusal:${command.gameId}`),
            target: {
                groupRef: { applicationId: 'rallar-server', workspaceId: 'default', groupId: command.gameId },
                principalRef: { applicationId: 'rallar-server', workspaceId: 'default', principalId: session.clientId }
            },
            typeId: 'relic.hunter.v1',
            resource: event,
            options: { reliability: 'at-least-once', ack: 'receiver', ttlMs: 15_000 }
        }
    ));
}
