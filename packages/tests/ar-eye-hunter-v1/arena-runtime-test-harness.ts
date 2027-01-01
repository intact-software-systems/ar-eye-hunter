import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import '../setup-browser-indexeddb.ts';
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { expect, vi } from 'vitest';

import type { RallarBrowserAiFacade } from '@shared-web/browser/rallar-ai.ts';
import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import type {
    RallarAuthState,
    RallarDirectorStatus,
    RallarFacade,
    RallarTypedMessageChannel
} from '@shared-web/browser/rallar.ts';
import type { RallarLeaveRoomOptions, RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import type { RallarGameEnvelope, RallarGameMatchStatus, RallarGamePeerReadiness } from '@shared-web/game/mod.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { AsyncNotifications } from '@shared/cache/async-notifications.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';

import { createInitialArenaState, toArenaSnapshot } from '@ar-eye-hunter/simulation.ts';
import { ArenaOperations } from '../../../apps/ar-eye-hunter-v1/src/arena-ui/arena-operations.tsx';
import type { GameRealtimeMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import type { ArenaPageClock } from '../../../apps/ar-eye-hunter-v1/src/game/arena-page-clock.ts';
import { arenaRecentRooms, arenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-room-entry.ts';
import { useRallarArena, type ArenaConnection } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/use-rallar-arena.ts';
import {
    createArenaRallarGameMatch,
    type ArenaRallarGameMatchHandle
} from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { TRUE_DEVICE_CLOCK } from './page-clock-fixture.ts';

export { mockAi, mockMatch, mockRallar, poseChannel };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; }).IS_REACT_ACT_ENVIRONMENT = true;

export const session: AuthSession = {
    clientId: 'hunter-1',
    accessToken: 'token-1',
    username: 'hunter',
    sessionId: 'session-1',
    expiresAtEpochMs: Date.now() + 60_000
};

export const arenaRoomRef: GroupRef = { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' };

type ArenaRoomStateFixture = Partial<Pick<RallarRoomState, 'currentRoomId' | 'currentRoom' | 'shownRoom'>>;

let authListeners = new AsyncNotifications<RallarAuthState>();
let socketListeners = new AsyncNotifications<RallarWsLifecycleEvent>();
const unsubscribe = vi.fn();
const mockMatch = vi.hoisted(() => ({
    stop: vi.fn(),
    status: vi.fn<ArenaRallarGameMatchHandle['status']>(emptyArenaMatchStatus),
    diagnostics: vi.fn(() => ({
        generatedAtEpochMs: 1,
        phase: 'starting',
        directorIsFresh: false,
        directorAuthority: 'none',
        egress: { reliable: 'empty', realtime: 'empty' },
        recovery: { status: 'idle' },
        knownPeerIds: [],
        readyPeerIds: [],
        notReadyPeerIds: [],
        capabilityCount: 0,
        rtcPeerCount: 0,
        realtimeHealth: [],
        issues: []
    })),
    canAppointDirector: vi.fn<ArenaRallarGameMatchHandle['canAppointDirector']>(() => ({
        allowed: true,
        status: 'allowed',
        policy: 'metadata-owner-admin-or-member-fallback'
    })),
    start: vi.fn(() => Promise.resolve()),
    reportCapability: vi.fn<ArenaRallarGameMatchHandle['reportCapability']>(() => Promise.resolve({ status: 'sent' })),
    appointIfElected: vi.fn<ArenaRallarGameMatchHandle['appointIfElected']>(() =>
        Promise.resolve({
            status: 'not-elected',
            election: {
                candidates: [],
                nowEpochMs: 1,
                capabilityTtlMs: 10_000
            },
            reason: 'The local peer is not the elected host.'
        })
    ),
    election: vi.fn<ArenaRallarGameMatchHandle['election']>(() => ({ candidates: [], nowEpochMs: Date.now(), capabilityTtlMs: 15_000 })),
    onStatus: vi.fn(() => vi.fn()),
    waitForReadyLanes: vi.fn<ArenaRallarGameMatchHandle['waitForReadyLanes']>(() => Promise.resolve(emptyPeerReadiness())),
    publishEvent: vi.fn<ArenaRallarGameMatchHandle['publishEvent']>(() => Promise.resolve({ status: 'sent' })),
    publishLive: vi.fn<ArenaRallarGameMatchHandle['publishLive']>(() => Promise.resolve({ status: 'sent' })),
    publishSnapshot: vi.fn(),
    sendIntent: vi.fn(),
    sendInput: vi.fn(),
    sendPresence: vi.fn(),
    requestSync: vi.fn<ArenaRallarGameMatchHandle['requestSync']>(() => Promise.resolve({ status: 'sent' }))
}));
type ArenaPoseChannel = RallarTypedMessageChannel<GameRealtimeMessage>;
type ArenaPoseListener = Parameters<ArenaPoseChannel['onRtc']>[0];

interface SentArenaPose {
    readonly roomRef: GroupRef | undefined;
    readonly intent: GameRealtimeMessage;
    readonly options: Parameters<ArenaPoseChannel['sendRtc']>[1];
}

/** The room channel of relayed positions, over RTC alone: it records what the page sends and refuses the WebSocket. */
const poseChannel = vi.hoisted(() => ({
    sent: [] as SentArenaPose[],
    listeners: new Set<ArenaPoseListener>(),
    open(roomRef: GroupRef | undefined) {
        const refuse = () => {
            throw new Error('A relayed position must not be able to use the WebSocket.');
        };
        return {
            send: refuse,
            sendWs: refuse,
            onWs: refuse,
            subscribe: refuse,
            sendRtc: async (intent: GameRealtimeMessage, options: SentArenaPose['options']) => {
                poseChannel.sent.push({ roomRef, intent, options });
            },
            onRtc: (listener: ArenaPoseListener) => {
                poseChannel.listeners.add(listener);
                return () => poseChannel.listeners.delete(listener);
            }
        };
    }
}));
const mockRallar = vi.hoisted(() => ({
    session: vi.fn(),
    auth: {
        restore: vi.fn(),
        onChange: vi.fn(),
        login: vi.fn(),
        registerAndLogin: vi.fn(),
        logout: vi.fn()
    },
    start: vi.fn(),
    compareDeadline: vi.fn<RallarFacade['compareDeadline']>(),
    deadlineAfter: vi.fn<RallarFacade['deadlineAfter']>(),
    people: { onChange: () => () => undefined },
    messages: {
        ws: { onMessage: () => () => undefined },
        room: (definition: { roomRef?: GroupRef; }) => poseChannel.open(definition.roomRef)
    },
    rooms: {
        state: vi.fn(),
        selected: vi.fn<RallarFacade['rooms']['selected']>(),
        onChange: vi.fn(),
        onPresenceRestore: () => () => undefined,
        refresh: vi.fn(),
        leave: vi.fn((_options: RallarLeaveRoomOptions) => Promise.resolve()),
        directory: vi.fn(),
        enter: vi.fn(),
        quickJoin: vi.fn<RallarFacade['rooms']['quickJoin']>(),
        create: vi.fn(),
        createAndSwitch: vi.fn(),
        rotateJoinCode: vi.fn(),
        join: vi.fn(),
        watchAccess: vi.fn<RallarFacade['rooms']['watchAccess']>(),
        readDirector: vi.fn<RallarFacade['rooms']['readDirector']>(),
        changeDirector: vi.fn<RallarFacade['rooms']['changeDirector']>()
    },
    director: {
        status: vi.fn(),
        onStatus: vi.fn(),
        appoint: vi.fn()
    },
    realtime: {
        onJson: vi.fn(),
        sendJson: vi.fn(),
        room: vi.fn(),
        health: vi.fn()
    },
    rtc: {
        status: vi.fn(),
        waitForRoomLane: vi.fn(),
        diagnostics: vi.fn()
    },
    ws: {
        onLifecycle: vi.fn<RallarFacade['ws']['onLifecycle']>(),
        onStatus: () => () => undefined,
        status: vi.fn()
    },
    subscriptions: vi.fn()
}));

vi.mock('@shared-web/browser/rallar.ts', async () => {
    const { createRallarDataFacade } = await import('@shared-web/browser/rallar-data.ts');
    const { RepositoryManager } = await import('@shared/cache/RepositoryManager.ts');
    const data = createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: (scope) => scope });
    const rooms: typeof mockRallar.rooms = {
        ...mockRallar.rooms,
        state: vi.fn(() => withShownRoom(mockRallar.rooms.state())),
        onChange: vi.fn((listener) => mockRallar.rooms.onChange((state: ArenaRoomStateFixture) => listener(withShownRoom(state)))),
        refresh: vi.fn(async () => withShownRoom(await mockRallar.rooms.refresh()))
    };
    return { rallar: { ...mockRallar, rooms, data } };
});

vi.mock('@shared-web/browser/connection/connection-http-api.ts', () => ({
    readApiConfig: vi.fn(() =>
        Promise.resolve({
            apiBaseUrl: 'https://api.test',
            wsBaseUrl: 'wss://api.test'
        })
    ),
    readIceCandidates: vi.fn(() =>
        Promise.resolve({
            iceServers: [
                { urls: 'stun:stun.test' }
            ]
        })
    )
}));

vi.mock('@shared-web/browser/auth/websocket-ticket-http-api.ts', () => ({
    readWebSocketTicketBackoffState: vi.fn(() => ({ status: 'idle' }))
}));

/** Refuses the page's avatar and its director's events unless a test answers. */
const mockAi = vi.hoisted(() => ({
    generateJson: vi.fn<RallarBrowserAiFacade['generateJson']>(),
    broadcastJson: vi.fn<RallarBrowserAiFacade['broadcastJson']>()
}));

vi.mock('@shared-web/browser/rallar-ai.ts', () => ({ createRallarBrowserAi: () => mockAi }));

vi.mock(
    '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts',
    async (importOriginal) => {
        const actual = await importOriginal<typeof import('../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts')>();
        return {
            ...actual,
            createArenaRallarGameMatch: vi.fn(() => mockMatch)
        };
    }
);

export namespace ArenaRuntimeTestHarness {
    export interface Mounted {
        readonly root: Root;
        readonly container: HTMLDivElement;
    }
}

export class ArenaRuntimeTestHarness {
    current: ArenaConnection | undefined;
    /** The page's clocks, taken at `render`. */
    clock: ArenaPageClock = TRUE_DEVICE_CLOCK;
    /** Runs when React has committed an arena snapshot and has not yet run that commit's effects. */
    onSnapshotCommit: ((snapshot: ArenaSnapshot | undefined) => void) | undefined;
    private mounted: ArenaRuntimeTestHarness.Mounted | undefined;

    reset(): void {
        arenaRoomEntry.stop();
        arenaRoomEntry.cancel();
        this.current = undefined;
        this.clock = TRUE_DEVICE_CLOCK;
        this.onSnapshotCommit = undefined;
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
            if (String(input).endsWith('/tournament')) {
                return Response.json(null);
            }
            if (String(input).endsWith('/group-moves')) {
                return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
            }
            throw new Error(`Unexpected arena fixture HTTP request: ${input}`);
        });
        resetArenaSessionFixture();
        resetArenaRoomsFixture();
        resetArenaRealtimeFixture();
        resetArenaDiagnosticsFixture();
        resetArenaMatchFixture();
    }

    async render(): Promise<void> {
        if (this.mounted) {
            throw new Error('The arena fixture is already mounted.');
        }
        const container = document.createElement('div');
        document.body.append(container);
        const root = createRoot(container);
        this.mounted = { root, container };
        const owner = this;
        function Harness() {
            const connection = useRallarArena(owner.clock);
            owner.current = connection;
            useLayoutEffect(() => owner.onSnapshotCommit?.(connection.arenaSnapshot), [connection.arenaSnapshot]);
            return null;
        }
        await act(async () => root.render(createElement(Harness)));
    }

    async unmount(): Promise<void> {
        const mounted = this.mounted;
        if (!mounted) {
            return;
        }
        await act(async () => mounted.root.unmount());
        mounted.container.remove();
        this.mounted = undefined;
        this.current = undefined;
    }

    async dispose(): Promise<void> {
        await this.unmount();
        await arenaRecentRooms.stop();
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    }
}

/** Renders the page's Ops panel into `root` from the arena hook's current connection; again to show a later one. */
export async function renderArenaOperations(arena: ArenaRuntimeTestHarness, root: Root): Promise<void> {
    const current = arena.current;
    if (!current) {
        throw new Error('Arena hook is not mounted');
    }
    await act(async () => root.render(createElement(ArenaOperations, { arena: current, reconnecting: false, localColor: '#00ffff', matchRemainingMs: 0 })));
}

/** The button in `container` whose whole text is `label`. */
export function requireButton(container: ParentNode, label: string): HTMLButtonElement {
    const found = [...container.querySelectorAll('button')].find((element) => element.textContent === label);
    if (!found) {
        throw new Error(`Missing button: ${label}`);
    }
    return found;
}

export async function emitAuthState(state: RallarAuthState): Promise<void> {
    mockRallar.session.mockReturnValue(state.session);
    await act(async () => {
        await authListeners.publishSequential(state);
    });
}

/** What the page's socket reports to the app, as `rallar.ws.onLifecycle` passes it on. */
export async function emitSocketLifecycle(event: Pick<RallarWsLifecycleEvent, 'kind' | 'reason'>): Promise<void> {
    if (event.kind === 'disconnected') {
        mockRallar.ws.status.mockReturnValue({ ...mockRallar.ws.status(), isOpen: false });
    }
    await act(async () => {
        await socketListeners.publishSequential({ ...event, status: mockRallar.ws.status(), atEpochMs: Date.now() });
    });
}

/**
 * Every other player in the room's presence answers the page's latest director offer with the arena it holds, or with
 * none, so a page that became the director stops holding its arena back at its next read (`ArenaDirectorStateRecovery`).
 */
export async function answerDirectorOffer(snapshot: ArenaSnapshot | null): Promise<void> {
    const offer = mockMatch.publishEvent.mock.calls.map(([event]) => event)
        .findLast((event) => event.kind === 'director-hand-over-offer');
    const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
    const room = mockRallar.rooms.state().currentRoom as GroupSnapshot | undefined;
    if (offer?.kind !== 'director-hand-over-offer' || !config?.onIntent || !room) {
        throw new Error('The page made no director offer in its room.');
    }
    for (const { sessionId } of room.activeSessions.filter((presence) => presence.sessionId !== session.sessionId)) {
        const envelope: RallarGameEnvelope<GameRealtimeMessage> = {
            protocol: 'ar-eye-hunter.v1',
            kind: 'intent',
            roomRef: arenaRoomRef,
            senderId: sessionId,
            senderGenerationId: `${sessionId}-generation`,
            seq: 1,
            sentAtEpochMs: Date.now(),
            directorEpoch: 1,
            payload: { protocol: 'ar-eye-hunter.v1', kind: 'player-hand-over-answer', sessionId, offerId: offer.offerId, snapshot }
        };
        await act(async () => {
            await config.onIntent?.(envelope);
        });
    }
}

/** The page's answers to its offer are read each quarter second (`offerArenaDirectorState`). */
const DIRECTOR_OFFER_READ_MS = 250;

/**
 * A page that became the director asks its players for the room's arena at its first read of its arena; every other
 * player answers with `answer`, by default holding none, and the page's next read of the answers ends its hold (`ArenaDirectorStateRecovery`).
 */
export async function settleDirectorStateRecovery(answer: ArenaSnapshot | null = null): Promise<void> {
    const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
    await act(async () => {
        config?.readSnapshot?.();
    });
    await waitForState(() => mockMatch.publishEvent.mock.calls.some(([event]) => event.kind === 'director-hand-over-offer'));
    await answerDirectorOffer(answer);
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 2 * DIRECTOR_OFFER_READ_MS));
    });
}

export async function waitForState(predicate: () => boolean): Promise<void> {
    await vi.waitFor(async () => {
        await act(async () => {
            await Promise.resolve();
        });
        expect(predicate()).toBe(true);
    });
}

function resetArenaSessionFixture(): void {
    authListeners = new AsyncNotifications<RallarAuthState>();
    unsubscribe.mockClear();
    mockRallar.auth.restore.mockReturnValue(session);
    mockRallar.session.mockReturnValue(session);
    mockRallar.auth.onChange.mockImplementation((listener) => {
        const subscription = authListeners.subscribe(listener);
        return () => {
            subscription.unsubscribe();
            unsubscribe();
        };
    });
    mockRallar.start.mockResolvedValue({
        session,
        connected: true,
        roomState: {
            rooms: [
                {
                    roomId: 'arena-1',
                    groupId: 'arena-1',
                    name: 'Arena: Vector Circuit',
                    snapshot: arenaMembershipSnapshot()
                }
            ],
            currentRoomId: 'arena-1'
        }
    });
    // The real scope, as `rallar.subscriptions()` returns it: the page's teardown runs what it added, its timers included.
    mockRallar.subscriptions.mockImplementation(() => new SubscriptionScope());
}

function resetArenaRoomsFixture(): void {
    mockRallar.rooms.state.mockReturnValue({
        rooms: [],
        currentRoomId: 'arena-1',
        currentRoomRef: arenaRoomRef,
        currentRoom: arenaMembershipSnapshot()
    });
    mockRallar.director.status.mockReturnValue({
        role: 'none',
        state: 'none',
        isDirector: false,
        isFresh: false
    });
    mockRallar.rooms.onChange.mockReturnValue(vi.fn());
    mockRallar.rooms.refresh.mockResolvedValue({
        rooms: [],
        currentRoomId: undefined
    });
    mockRallar.rooms.directory.mockResolvedValue({ entries: [], nextCursor: null });
    mockRallar.rooms.enter.mockReset();
    mockRallar.rooms.quickJoin.mockReset().mockResolvedValue({ status: 'unavailable' });
    mockRallar.rooms.create.mockReset();
    mockRallar.rooms.createAndSwitch.mockReset();
    mockRallar.rooms.rotateJoinCode.mockReset();
    mockRallar.rooms.readDirector.mockReset();
    mockRallar.rooms.changeDirector.mockReset();
    mockRallar.compareDeadline.mockReset().mockReturnValue('before');
    // The page places the server's time unless a test says otherwise.
    mockRallar.deadlineAfter.mockReset().mockImplementation((durationMs) => Date.now() + durationMs);
    mockRallar.director.onStatus.mockReturnValue(vi.fn());
}

function resetArenaRealtimeFixture(): void {
    mockRallar.realtime.onJson.mockReturnValue(vi.fn());
    poseChannel.sent.length = 0;
    poseChannel.listeners.clear();
    mockRallar.realtime.room.mockReturnValue({
        send: vi.fn(() =>
            Promise.resolve({
                status: 'sent',
                peerIds: ['peer-b'],
                desiredPeerIds: ['peer-b'],
                results: [],
                transport: 'rtc',
                laneId: 'combat'
            })
        )
    });
    mockRallar.realtime.health.mockReturnValue([]);
}

function resetArenaDiagnosticsFixture(): void {
    socketListeners = new AsyncNotifications<RallarWsLifecycleEvent>();
    mockRallar.ws.onLifecycle.mockImplementation((listener) => socketListeners.subscribe(listener).unsubscribe);
    mockRallar.ws.status.mockReturnValue({
        connectState: 'connected',
        readyState: 'open',
        isOpen: true,
        reconnecting: false,
        reconnectEnabled: true,
        reconnectAttempts: 0,
        maxReconnectAttempts: 5,
        reconnectExhausted: false
    });
    mockRallar.rtc.status.mockReturnValue({
        laneId: 'motion',
        knownPeerIds: ['peer-b'],
        activePeerIds: ['peer-b'],
        peerIdsWithNoReconnectableLanes: [],
        readyPeerIds: ['peer-b'],
        peers: []
    });
    mockRallar.rtc.diagnostics.mockResolvedValue({
        generatedAtEpochMs: 1,
        peerCount: 1,
        connectedPeerCount: 1,
        relayPeerCount: 0,
        peers: []
    });
    mockRallar.rtc.waitForRoomLane.mockResolvedValue({
        status: 'closed',
        ready: [],
        notReady: []
    });
}

function resetArenaMatchFixture(): void {
    mockAi.generateJson.mockReset().mockRejectedValue(new Error('AI is unavailable in this runtime fixture'));
    mockAi.broadcastJson.mockReset().mockResolvedValue({ transport: 'realtime' });
    mockMatch.stop.mockClear();
    mockMatch.status.mockReset().mockImplementation(emptyArenaMatchStatus);
    mockMatch.diagnostics.mockClear();
    mockMatch.canAppointDirector.mockClear();
    mockMatch.start.mockClear();
    mockMatch.reportCapability.mockClear();
    mockMatch.appointIfElected.mockReset();
    mockMatch.election.mockClear();
    mockMatch.onStatus.mockClear();
    mockMatch.waitForReadyLanes.mockClear();
    mockMatch.publishEvent.mockClear();
    mockMatch.publishLive.mockClear();
    mockMatch.publishSnapshot.mockClear();
    mockMatch.sendIntent.mockClear();
    mockMatch.sendInput.mockReset().mockResolvedValue({ status: 'sent' });
    mockMatch.sendPresence.mockClear();
    mockMatch.requestSync.mockClear();
}

export function freshDirectorStatus(): RallarDirectorStatus {
    return {
        roomId: 'arena-1',
        role: 'director',
        state: 'fresh',
        appointment: {
            version: 1,
            mode: 'appointed-spa',
            sessionId: session.sessionId,
            principalId: session.clientId,
            epoch: 1,
            appointedAtEpochMs: 1,
            heartbeatTtlMs: 10_000
        },
        isDirector: true,
        isFresh: true,
        active: true,
        freshness: 'fresh',
        lastHeartbeatAtEpochMs: 1,
        nowEpochMs: 1
    };
}

export function arenaSnapshot(revision: number): ArenaSnapshot {
    return {
        ...toArenaSnapshot(
            {
                ...createInitialArenaState(1_000, 1_000),
                revision
            },
            'arena-1',
            1_000 + revision
        ),
        revision
    };
}

export function emptyPeerReadiness(): RallarGamePeerReadiness {
    return {
        status: 'empty',
        laneIds: [],
        readyPeerIds: [],
        notReadyPeerIds: [],
        missingPeerIds: [],
        extraPeerIds: [],
        observedCount: 0,
        lanes: []
    };
}

function emptyArenaMatchStatus(): RallarGameMatchStatus {
    return {
        phase: 'connecting',
        protocol: 'ar-eye-hunter.v1',
        topicId: 'room.ar-eye-hunter.director',
        directorPeerId: undefined,
        directorIsFresh: false,
        directorAuthority: 'none',
        egress: { reliable: 'empty', realtime: 'empty' },
        recovery: { status: 'idle' },
        started: true,
        stopped: false,
        updatedAtEpochMs: 1
    };
}

/** As the platform has it: the shown room is the current one while there is one, of which a test may state the id alone. */
function withShownRoom(state: ArenaRoomStateFixture): ArenaRoomStateFixture {
    const { currentRoomId, currentRoom = arenaMembershipSnapshot(), shownRoom } = state;
    return {
        ...state,
        shownRoom: currentRoomId === undefined ? shownRoom : { ...currentRoom, group: { ...currentRoom.group, groupId: currentRoomId } }
    };
}

export function arenaMembershipSnapshot(): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...arenaRoomRef, sessionIds: ['session-1', 'peer-1', 'peer-b', 'target', 'director-session'] });
    return {
        ...snapshot,
        members: snapshot.members.map((member) => ({ ...member, principalId: member.principalId === 'session-1' ? session.clientId : member.principalId })),
        activeSessions: snapshot.activeSessions.map((presence) => ({
            ...presence,
            principalId: presence.sessionId === 'session-1' ? session.clientId : presence.principalId,
            expiresAtEpochMs: Date.now() + 60_000
        }))
    };
}
