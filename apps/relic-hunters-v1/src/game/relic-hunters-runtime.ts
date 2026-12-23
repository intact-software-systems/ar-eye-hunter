import {
    decodeRelicSnapshotPayload,
    hasUnfinishedRelicParticipation,
    type RelicActionInput,
    type RelicCharacterId,
    type RelicCommand,
    type RelicHunterEvent,
    type RelicPublicSnapshot,
    type RelicRoundTransitionEvent,
    type RelicServerEvent
} from '@relic-hunters/mod.ts';
import { RELIC_EXPEDITION_CAPACITY } from '@relic-hunters/src/model.ts';
import { relicPlayerId } from '@relic-hunters/src/relic-tournament-participation.ts';
import type { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import type {
    RejoinAfterSuspension,
    RejoinAfterSuspensionInput
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import { watchPageInterruption } from '@shared-web/browser/connection/server-clock/watch-page-interruption.ts';
import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import type {
    RallarAuthChangeListener,
    RallarAuthState,
    RallarRoomPresenceWaitOptions,
    RallarRoomPresenceWaitResult,
    RallarRoomState,
    RallarRoomSummary,
    RallarStartOptions,
    RallarStartResult,
    RallarSubscriptionScope,
    RallarUnsubscribe
} from '@shared-web/browser/rallar.ts';
import type { RallarRoomDirectory } from '@shared-web/browser/rooms/directory/rallar-room-directory.ts';
import { isRoomEntryRefused } from '@shared-web/browser/rooms/entry/is-room-entry-refused.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { RallarRoomMove } from '@shared-web/browser/rooms/move/rallar-room-move.ts';
import type { RallarRecentRooms } from '@shared-web/browser/rooms/recent-rooms/rallar-recent-rooms.ts';
import { startScheduledGameplay } from '@shared-web/browser/rooms/sessions/start-scheduled-gameplay.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupDirectoryListing } from '@shared/api/group-directory/group-directory-listing.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupJoinMode, GroupSnapshot } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import type { RallarGameAuthorityClientStatus } from '@shared/rallar-game/mod.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { ThrottledFlush } from '@shared/resilience/timing/throttled-flush.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';

import {
    createInitialRelicRuntimeDiagnostics,
    toAcceptedRelicSnapshotDiagnostics,
    toIgnoredRelicSnapshotDiagnostics,
    toRelicRoomDiagnostics,
    toRelicRoundTransitionDiagnostics,
    type RelicRuntimeDiagnostics
} from './relic-runtime-diagnostics.ts';
import {
    classifyRelicSnapshotAcceptance,
    type RelicSnapshotSource
} from './relic-snapshot-ordering.ts';
import { createRelicRoomName } from './runtime/create-relic-room-name.ts';
import { deliverRelicCommand } from './runtime/deliver-relic-command.ts';
import { isRelicDisconnected } from './runtime/is-relic-disconnected.ts';
import {
    createRelicRematchDraft,
    type RelicCommandDraft,
    type RelicRematchDraft
} from './runtime/relic-command-draft.ts';
import { RelicExpeditionParticipation } from './runtime/relic-expedition-participation.ts';
import { acceptRelicHunterFeedback, expireRelicHunterFeedback } from './runtime/relic-hunter-feedback.ts';
import { RelicRoundDeadlineRepair } from './runtime/relic-round-deadline-repair.ts';
import { toCreatedRelicRoomSnapshot } from './runtime/to-created-relic-room-snapshot.ts';
import type { RelicWsCommandDelivery } from './send-relic-ws-command.ts';
import type { RelicHunterEventSubscription } from './subscribe-relic-hunter-events.ts';
import type { RelicRoundTransitionSubscription } from './subscribe-relic-round-transitions.ts';
import { toRelicCommandPhase } from './to-relic-command-phase.ts';

const SNAPSHOT_REPAIR_INTERVAL_MS = 2_000;
const LEAVE_IN_FLIGHT = 'leave-expedition';
const INTERRUPTED_ROOM_CHANGE = 'Changing rooms was interrupted. Choose the room again if you are not in it.';
const UNFINISHED_EXPEDITION = 'Use Leave expedition before entering or watching another expedition.';

/** The platform ended the page's connection: it returns by itself, another tab took over, or it could not return. */
export type RelicDisconnectedPhase = 'rejoining' | 'replaced' | 'rejoin-failed';

export type RelicHuntersRuntimePhase =
    | RelicDisconnectedPhase
    | 'signed-out'
    | 'authenticating'
    | 'connecting'
    | 'connected'
    | 'joining-room'
    | 'ready'
    | 'degraded'
    | 'error';

interface RelicAuthentication {
    readonly mode: 'login' | 'register';
    readonly username: string;
    readonly password: string;
    readonly displayName: string | undefined;
}

export namespace RelicHuntersRuntime {
    export type SessionStart = Pick<RallarStartResult, 'session' | 'connected' | 'roomState'>;

    export interface Dependencies extends RelicExpeditionParticipation.Dependencies {
        readonly roomMove: RallarRoomMove;
        readonly roomEntry: RallarRoomEntry;
        readonly roomScope: StateScope;
        readonly recentRooms: RallarRecentRooms;
        readonly directory: RallarRoomDirectory;
        readonly timers: Timers;
        restoreSession(): AuthSession | undefined;
        start(options: RallarStartOptions): Promise<RelicHuntersRuntime.SessionStart>;
        subscriptions(): RallarSubscriptionScope;
        login(username: string, password: string): Promise<AuthSession>;
        register(username: string, password: string, displayName?: string): Promise<AuthSession>;
        logout(): Promise<void>;
        onAuthChange(listener: RallarAuthChangeListener): RallarUnsubscribe;
        readonly activity: Pick<BrowserActivity, 'isActive' | 'onChange'>;
        onSocketLifecycle(listener: (event: RallarWsLifecycleEvent) => void): RallarUnsubscribe;
        startRejoining(input: Omit<RejoinAfterSuspensionInput, 'ws'>): RejoinAfterSuspension;
        roomState(): RallarRoomState;
        refreshRooms(): Promise<RallarRoomState>;
        waitForPresence(roomId: string, options: RallarRoomPresenceWaitOptions): Promise<RallarRoomPresenceWaitResult>;
        onRoomsChange(handler: (state: RallarRoomState) => void): RallarUnsubscribe;
        onSnapshotMessage(handler: (event: RelicServerEvent) => void): RallarUnsubscribe;
        onAuthoritySnapshotMessage(handler: (event: RelicServerEvent) => void): RallarUnsubscribe;
        onSnapshotRecovery(listener: () => void): RallarUnsubscribe;
        onRoundTransitionMessage(roomId: string, subscription: RelicRoundTransitionSubscription): RallarUnsubscribe;
        onHunterEventMessage(roomId: string, subscription: RelicHunterEventSubscription): RallarUnsubscribe;
        authorityStatus(): RallarGameAuthorityClientStatus | undefined;
        publishRtcSnapshot(snapshot: RelicPublicSnapshot): Promise<boolean>;
        createRoomNameSeed(): string;
        createRoom(
            displayName: string,
            joinMode: GroupJoinMode,
            directoryListing?: GroupDirectoryListing
        ): Promise<GroupSnapshot>;
        joinRoom(roomId: string, participation: 'preserve' | 'player' | 'spectator'): Promise<void>;
        leaveRoom(roomId: string): Promise<void>;
        initializeGame(roomId: string): Promise<RelicPublicSnapshot | undefined>;
        sendWsCommand(roomId: string, command: RelicCommand): Promise<RelicWsCommandDelivery | undefined>;
        resetGame(roomId: string): Promise<RelicPublicSnapshot | undefined>;
    }

    export interface Connection extends Actions {
        readonly roomMove: RallarRoomMove;
        readonly roomEntry: RallarRoomEntry;
        readonly recentRooms: RallarRecentRooms;
        readonly participation: 'player' | 'spectator' | undefined;
        readonly onlinePlayerCount: number;
        readonly session: AuthSession | undefined;
        readonly playerId: string | undefined;
        readonly connectionState: RelicHuntersRuntimePhase;
        readonly diagnostics: RelicRuntimeDiagnostics;
        readonly error: string | undefined;
        readonly roomId: string | undefined;
        readonly rooms: readonly RallarRoomSummary[];
        readonly directory: RallarRoomDirectory.State;
        readonly snapshot: RelicPublicSnapshot | undefined;
        readonly roundTransition: RelicRoundTransitionEvent | undefined;
        readonly lastHunterEvent: RelicHunterEvent | undefined;
    }

    export interface Actions {
        /** Takes the connection back after another tab took it, or after the page could not return by itself. */
        reconnect(): void;
        login(username: string, password: string): Promise<void>;
        register(username: string, password: string, displayName?: string): Promise<void>;
        logout(): Promise<void>;
        refreshRooms(): Promise<void>;
        createRoom(
            joinMode?: GroupJoinMode,
            directoryListing?: GroupDirectoryListing
        ): Promise<GroupSnapshot | undefined>;
        joinRoom(roomId: string): Promise<void>;
        watchRoom(roomId: string): Promise<void>;
        joinAsPlayer(): Promise<void>;
        leaveRoom(): Promise<void>;
        leaveExpedition(): Promise<void>;
        takeKeeper(): Promise<void>;
        joinExpedition(characterId?: RelicCharacterId): Promise<void>;
        startExpedition(): Promise<void>;
        setRematchReady(ready: boolean, characterId: RelicCharacterId): Promise<void>;
        startRematch(): Promise<void>;
        setRematchRoundLimit(timeLimitMs: number): Promise<void>;
        submitAction(action: RelicActionInput): Promise<void>;
        forceResolveRound(): Promise<void>;
        pickupRelic(relicId: string): Promise<void>;
        continueReview(): Promise<void>;
        setRoundLimit(timeLimitMs: number): Promise<void>;
        resetExpedition(): Promise<void>;
    }

    export interface Attempt {
        readonly generation: number;
        readonly roomGeneration: number;
        readonly participation?: 'player' | 'spectator';
        readonly session: AuthSession;
        readonly roomId: string | undefined;
    }
}

/** Owns the page's authenticated connection, current expedition and delivery lifecycle. */
export class RelicHuntersRuntime {
    private readonly deps: RelicHuntersRuntime.Dependencies;
    private connection: RelicHuntersRuntime.Connection;
    private readonly notifications = new SynchronousNotifications<void>((error) => {
        console.error('Error notifying Relic runtime listener', error);
    });
    private active = false;
    private generation = 0;
    private roomGeneration = 0;
    private readonly connectionStarts = new SingleFlight<string, void>();
    private readonly departures = new SingleFlight<string, void>();
    private bootstrap: AbortController | undefined;
    private lifecycle: RallarSubscriptionScope | undefined;
    private rejoining: RejoinAfterSuspension | undefined;
    private leavingRoom = false;
    /** What the player asked for and did not get because the page was disconnected; shown once it is back. */
    private returnError: string | undefined;
    private transport: RallarSubscriptionScope | undefined;
    private roomListeners: RallarSubscriptionScope | undefined;
    private snapshotRequest = 0;
    private roomRefreshRequest = 0;
    private stopSnapshotRepair: (() => void) | undefined;
    private readonly admission: RelicExpeditionParticipation;
    private readonly roundRepair: RelicRoundDeadlineRepair;

    public constructor(deps: RelicHuntersRuntime.Dependencies) {
        this.deps = deps;
        this.admission = new RelicExpeditionParticipation(deps);
        this.roundRepair = new RelicRoundDeadlineRepair({
            timers: deps.timers,
            refresh: () => this.hydrateRoom('timeout-repair')
        }, { intervalMs: SNAPSHOT_REPAIR_INTERVAL_MS });
        const session = deps.restoreSession();
        this.connection = {
            roomMove: deps.roomMove,
            roomEntry: deps.roomEntry,
            recentRooms: deps.recentRooms,
            session,
            playerId: session?.sessionId,
            connectionState: session ? 'connecting' : 'signed-out',
            diagnostics: createInitialRelicRuntimeDiagnostics(session),
            error: undefined,
            roomId: undefined,
            rooms: [],
            participation: undefined,
            onlinePlayerCount: 0,
            directory: { status: 'idle', entries: [], error: undefined },
            snapshot: undefined,
            roundTransition: undefined,
            lastHunterEvent: undefined,
            ...this.actions()
        };
    }

    public readonly getState = (): RelicHuntersRuntime.Connection => this.connection;
    public readonly subscribe = (listener: () => void): RallarUnsubscribe =>
        this.notifications.subscribe(listener).unsubscribe;

    public async start(): Promise<void> {
        if (this.active) {
            return;
        }
        this.active = true;
        const generation = this.generation;
        // Reserve ownership before publication: a listener can stop and restart synchronously.
        const lifecycle = this.deps.subscriptions();
        this.lifecycle = lifecycle;
        this.diagnose({ middlewareConnected: false });
        if (this.lifecycle !== lifecycle) {
            return;
        }
        this.deps.roomEntry.start();
        if (this.lifecycle !== lifecycle) {
            return;
        }
        void this.deps.recentRooms.start();
        if (this.lifecycle !== lifecycle) {
            return;
        }
        this.observeDisconnections(lifecycle);
        lifecycle.add(this.deps.onAuthChange((state) => this.authChanged(state)));
        if (this.lifecycle !== lifecycle) {
            return;
        }
        lifecycle.add(this.deps.roomEntry.onChange((state) => this.entryChanged(state)));
        if (this.lifecycle !== lifecycle) {
            return;
        }
        if (this.generation === generation) {
            await this.connect();
        }
        else {
            // Auth replay may already have started a connection for the restored session.
            await Promise.all(this.connectionStarts.completions());
        }
    }

    public stop(): void {
        this.active = false;
        this.invalidateConnection();
        this.lifecycle?.unsubscribe();
        this.lifecycle = undefined;
        void this.deps.recentRooms.stop();
        this.deps.roomEntry.stop();
    }

    private actions(): RelicHuntersRuntime.Actions {
        return {
            reconnect: () => this.rejoining?.resume(),
            login: (username, password) =>
                this.authenticate({ mode: 'login', username, password, displayName: undefined }),
            register: (username, password, displayName) =>
                this.authenticate({ mode: 'register', username, password, displayName }),
            logout: () => this.logout(),
            refreshRooms: () => this.refreshRooms(),
            createRoom: (joinMode = 'open', directoryListing) => this.createRoom(joinMode, directoryListing),
            joinRoom: (roomId) => this.joinRoom(roomId, 'preserve'),
            watchRoom: (roomId) => this.joinRoom(roomId, 'spectator'),
            joinAsPlayer: () => this.joinAsPlayer(),
            leaveRoom: () => this.depart(true),
            leaveExpedition: () => this.depart(false),
            takeKeeper: () => this.sendCommand({ kind: 'take-keeper' }),
            joinExpedition: (characterId) => this.sendCommand({ kind: 'join-expedition', characterId }),
            startExpedition: () => this.sendCommand({ kind: 'start-expedition' }),
            setRematchReady: (ready, characterId) =>
                this.sendRematchCommand({ kind: 'set-rematch-ready', ready, characterId }),
            startRematch: () => this.sendRematchCommand({ kind: 'start-rematch' }),
            setRematchRoundLimit: (timeLimitMs) =>
                this.sendRematchCommand({ kind: 'set-rematch-round-limit', timeLimitMs }),
            submitAction: (action) => this.sendCommand({ kind: 'submit-action', action }),
            forceResolveRound: () => this.sendCommand({ kind: 'force-resolve-round' }),
            pickupRelic: (relicId) => this.sendCommand({ kind: 'pickup-relic', relicId }),
            continueReview: async () => {
                if (this.connection.snapshot?.phase === 'review') {
                    await this.sendCommand({ kind: 'continue-review' });
                }
            },
            setRoundLimit: (timeLimitMs) => this.sendCommand({ kind: 'set-round-limit', timeLimitMs }),
            resetExpedition: () => this.sendCommand({ kind: 'reset-expedition' })
        };
    }

    private publish(patch: Partial<RelicHuntersRuntime.Connection>): void {
        const next = { ...this.connection, ...patch };
        this.connection = {
            ...next,
            playerId: next.session ? relicPlayerId(next.snapshot?.tournament?.binding ?? null, next.session) : undefined
        };
        this.notifications.publishLatest(undefined);
    }

    private diagnose(patch: Partial<RelicRuntimeDiagnostics>): void {
        this.publish({ diagnostics: { ...this.connection.diagnostics, ...patch } });
    }

    private phase(
        phase: RelicHuntersRuntimePhase,
        diagnostics: Partial<RelicRuntimeDiagnostics> = {},
        state: Partial<RelicHuntersRuntime.Connection> = {}
    ): void {
        this.publish({
            ...state,
            connectionState: phase,
            diagnostics: { ...this.connection.diagnostics, ...diagnostics, phase }
        });
    }

    private authChanged(state: RallarAuthState): void {
        if (!this.active) {
            return;
        }
        if (!state.authenticated || !state.session) {
            this.signedOut();
            return;
        }
        if (sameSession(this.connection.session, state.session)) {
            return;
        }
        this.invalidateConnection();
        const generation = this.generation;
        this.publish({
            session: state.session,
            connectionState: 'connecting',
            diagnostics: createInitialRelicRuntimeDiagnostics(state.session),
            roomId: undefined,
            rooms: [],
            participation: undefined,
            onlinePlayerCount: 0,
            directory: { status: 'idle', entries: [], error: undefined },
            snapshot: undefined,
            roundTransition: undefined,
            lastHunterEvent: undefined
        });
        if (this.active && this.generation === generation) {
            void this.connect();
        }
    }

    private entryChanged(state: RallarRoomEntry.State): void {
        if (!this.active || this.isDisconnected() || state.status !== 'pending') {
            return;
        }
        if (state.destination?.intent === 'preview-session') {
            if (this.connection.diagnostics.middlewareConnected) {
                void this.deps.roomEntry.resume();
            }
            return;
        }
        // The leave decides whether the player may enter; finishDeparture asks again once it has.
        if (this.connection.diagnostics.commandInFlight === LEAVE_IN_FLIGHT) {
            return;
        }
        // Admission can finish before expedition hydration; absence is not evidence of participation.
        if (this.connection.participation === 'player' && !this.connection.snapshot) {
            return;
        }
        if (this.blocksEntry(state)) {
            this.deps.roomEntry.cancel();
            this.operationFailed(new Error(UNFINISHED_EXPEDITION));
            return;
        }
        if (this.connection.diagnostics.middlewareConnected) {
            void this.deps.roomEntry.resume();
        }
    }

    private blocksEntry({ destination }: RallarRoomEntry.State): boolean {
        return this.blocksRoomChange() &&
            (this.connection.diagnostics.commandInFlight !== undefined ||
                destination?.participation === 'spectator' ||
                destination?.roomRef.groupId !== this.connection.roomId);
    }

    private signedOut(): void {
        this.invalidateConnection();
        this.publish({
            session: undefined,
            connectionState: 'signed-out',
            diagnostics: createInitialRelicRuntimeDiagnostics(undefined),
            roomId: undefined,
            rooms: [],
            participation: undefined,
            onlinePlayerCount: 0,
            directory: { status: 'idle', entries: [], error: undefined },
            snapshot: undefined,
            roundTransition: undefined,
            lastHunterEvent: undefined,
            error: undefined
        });
        // An ended connection stopped it; it captures the invitations opened while signed out.
        this.deps.roomEntry.start();
    }

    private invalidateConnection(): void {
        this.generation++;
        this.leavingRoom = false;
        this.returnError = undefined;
        this.snapshotRequest++;
        this.roomRefreshRequest++;
        this.bootstrap?.abort();
        this.bootstrap = undefined;
        this.connectionStarts.clear();
        this.transport?.unsubscribe();
        this.transport = undefined;
        this.deps.directory.stop();
        this.roomListeners?.unsubscribe();
        this.roomListeners = undefined;
        this.stopSnapshotRepair?.();
        this.stopSnapshotRepair = undefined;
        this.roundRepair.clear();
    }

    private attempt(): RelicHuntersRuntime.Attempt | undefined {
        const session = this.connection.session;
        return this.active && session
            ? {
                generation: this.generation,
                roomGeneration: this.roomGeneration,
                session,
                roomId: this.connection.roomId,
                participation: this.connection.participation
            }
            : undefined;
    }

    private current(attempt: RelicHuntersRuntime.Attempt, requireRoom = false): boolean {
        return this.active && this.generation === attempt.generation &&
            sameSession(this.deps.restoreSession(), attempt.session) &&
            (!requireRoom ||
                (this.connection.roomId === attempt.roomId && this.roomGeneration === attempt.roomGeneration &&
                    this.connection.participation === attempt.participation));
    }

    private connect(): Promise<void> {
        if (!this.active) {
            return Promise.resolve();
        }
        const session = this.deps.restoreSession();
        if (!session) {
            this.signedOut();
            return Promise.resolve();
        }
        if (this.connection.diagnostics.middlewareConnected && sameSession(this.connection.session, session)) {
            return Promise.resolve();
        }
        const key = JSON.stringify([this.generation, session.clientId, session.sessionId]);
        return this.connectionStarts.run(key, () => this.connectSession(session));
    }

    private async connectSession(session: AuthSession): Promise<void> {
        const attempt = this.connectionAttempt(session);
        this.phase('connecting', createInitialRelicRuntimeDiagnostics(session), { session, error: undefined });
        if (!this.current(attempt)) {
            return;
        }
        this.deps.roomEntry.start();
        const watch = watchPageInterruption(this.deps.activity);
        try {
            const started = await this.startSession(attempt);
            if (!started) {
                return;
            }
            this.installTransport(attempt);
            if (!this.current(attempt)) {
                return;
            }
            await this.deps.roomEntry.resume();
            if (this.current(attempt)) {
                await this.showConnection(attempt, started);
            }
        }
        catch (error) {
            if (!this.current(attempt)) {
                return;
            }
            // A page hidden during its connect cannot finish it.
            if (watch.stop()) {
                this.rejoining?.resume();
                return;
            }
            const message = toError(error).message;
            this.phase('error', { lastError: message }, { error: message });
        }
        finally {
            watch.stop();
        }
    }

    private connectionAttempt(session: AuthSession): RelicHuntersRuntime.Attempt {
        return {
            generation: this.generation,
            roomGeneration: this.roomGeneration,
            session,
            roomId: this.connection.roomId
        };
    }

    /** Answers nothing once the page is signed out or the attempt was overtaken. */
    private async startSession(
        attempt: RelicHuntersRuntime.Attempt
    ): Promise<RelicHuntersRuntime.SessionStart | undefined> {
        this.bootstrap = new AbortController();
        const started = await this.deps.start({
            refreshRooms: this.deps.roomEntry.getState().status === 'idle' ||
                this.deps.roomEntry.getState().destination?.intent === 'preview-session',
            signal: this.bootstrap.signal
        });
        if (!this.current(attempt)) {
            return undefined;
        }
        if (!started.connected || !started.session) {
            this.signedOut();
            return undefined;
        }
        return started;
    }

    private async showConnection(
        attempt: RelicHuntersRuntime.Attempt,
        started: RelicHuntersRuntime.SessionStart
    ): Promise<void> {
        const entry = this.deps.roomEntry.getState();
        const roomState = entry.status === 'entered'
            ? this.deps.roomState()
            : entry.status !== 'idle' && entry.destination?.intent !== 'preview-session'
            ? { rooms: [], currentRoomId: undefined, members: [] }
            : started.roomState ?? await this.deps.refreshRooms();
        if (!this.current(attempt)) {
            return;
        }
        this.adoptRoom(roomState, false);
        await this.completeBootstrap(attempt);
        if (this.current(attempt)) {
            await this.deps.directory.start();
        }
    }

    private observeDisconnections(lifecycle: RallarSubscriptionScope): void {
        const rejoining = this.deps.startRejoining({
            suspended: () => {
                if (this.connection.session && this.connection.connectionState !== 'authenticating') {
                    this.endConnection('rejoining', undefined);
                }
            },
            rejoin: (signal) => this.rejoin(signal),
            failed: (error) => {
                if (this.connection.connectionState === 'rejoining') {
                    this.endConnection('rejoin-failed', error.message);
                }
            }
        });
        this.rejoining = rejoining;
        lifecycle.add(() => rejoining.stop());
        lifecycle.add(this.deps.onSocketLifecycle((event) => {
            if (event.kind === 'disconnected' && event.reason === CONNECTION_REPLACED_CLOSE.reason) {
                this.endConnection('replaced', undefined);
            }
        }));
    }

    private isDisconnected(): boolean {
        return isRelicDisconnected(this.connection.connectionState);
    }

    /**
     * Keeps the expedition on screen. Room entry stops before the platform reports the room as left, so its next start
     * enters the room this tab saved, as a page load does.
     */
    private endConnection(phase: RelicDisconnectedPhase, error: string | undefined): void {
        const { roomId, connectionState } = this.connection;
        const leftRoom = this.leavingRoom;
        const returnError = connectionState === 'joining-room' ? INTERRUPTED_ROOM_CHANGE : this.returnError;
        this.invalidateConnection();
        this.returnError = returnError;
        this.phase(phase, {
            middlewareConnected: false,
            wsListenerReady: false,
            roomListenerReady: false,
            rtcReady: false,
            authorityReady: false,
            commandInFlight: undefined,
            lastError: error
        }, {
            error,
            ...(leftRoom && { roomId: undefined, snapshot: undefined, participation: undefined })
        });
        this.deps.roomEntry.stop();
        if (leftRoom) {
            this.forgetLeftRoom(roomId);
        }
        else if (!this.savesRoomToEnter()) {
            this.saveRoomToEnter(roomId);
        }
    }

    /** An invitation opened during the leave outlives it. */
    private forgetLeftRoom(roomId: string | undefined): void {
        const { status, destination } = this.deps.roomEntry.getState();
        if (status !== 'pending' && destination?.roomRef.groupId === roomId) {
            this.deps.roomEntry.cancel();
        }
    }

    /** An entry that failed, and a session preview, name a room its player is not in. */
    private savesRoomToEnter(): boolean {
        const { status, failure } = this.deps.roomEntry.getState();
        return status === 'pending' || status === 'entered' || failure?.kind === 'partial';
    }

    private saveRoomToEnter(roomId: string | undefined): void {
        const session = this.deps.restoreSession();
        if (roomId && session) {
            this.deps.roomEntry.returnTo({ ...this.deps.roomScope, groupId: roomId }, session.clientId);
        }
    }

    /** Connects without a room when it is closed to its player, whom room entry tells; rejects when it did not connect. */
    private async rejoin(signal: AbortSignal): Promise<void> {
        const session = this.deps.restoreSession();
        // It is back, or its player signed out or in meanwhile.
        if (this.connection.connectionState !== 'rejoining' || !session) {
            return;
        }
        const attempt = this.connectionAttempt(session);
        signal.addEventListener('abort', () => {
            if (this.current(attempt) && this.connection.connectionState === 'rejoining') {
                this.endConnection('rejoining', undefined);
            }
        }, { once: true });
        // The platform follows the same user's newer session without telling.
        this.publish({ session });
        this.deps.roomEntry.start();
        const started = await this.startSession(attempt);
        if (started) {
            await this.returnToRoom(attempt, started);
        }
        if (this.connection.session && !this.current(attempt)) {
            throw new Error('The connection ended before the expedition was entered.');
        }
    }

    /** Listens to the rooms only once inside, or the empty state before it would take the expedition off the screen. */
    private async returnToRoom(
        attempt: RelicHuntersRuntime.Attempt,
        started: RelicHuntersRuntime.SessionStart
    ): Promise<void> {
        let entry: RallarRoomEntry.State;
        // Another room chosen meanwhile overtakes the entry, which then answers `pending`.
        do {
            const chosen = this.deps.roomEntry.getState();
            if (this.blocksEntry(chosen)) {
                this.returnError = UNFINISHED_EXPEDITION;
                this.saveRoomToEnter(this.connection.roomId);
            }
            else if (chosen.destination?.intent === 'preview-session') {
                this.saveRoomToEnter(this.connection.roomId);
            }
            entry = await this.deps.roomEntry.resume();
            if (!this.current(attempt)) {
                return;
            }
        }
        while (entry.status === 'pending');
        if (entry.failure && !isRoomEntryRefused(entry.failure)) {
            throw new Error(entry.failure.message, { cause: entry.failure.cause });
        }
        // Room entry itself tells why the room refused its player.
        const returnError = entry.failure ? undefined : this.returnError;
        this.returnError = undefined;
        this.installTransport(attempt);
        await this.showConnection(attempt, started);
        if (returnError && this.current(attempt)) {
            this.operationFailed(new Error(returnError));
        }
    }

    private installTransport(attempt: RelicHuntersRuntime.Attempt): void {
        this.transport?.unsubscribe();
        this.transport = this.deps.subscriptions();
        this.transport
            .add(this.deps.directory.onChange((directory) => {
                if (this.current(attempt)) {
                    this.publish({ directory });
                }
            }))
            .add(this.deps.onSnapshotMessage((event) => this.receiveSnapshot(attempt, event, 'rallar-ws')))
            .add(this.deps.onAuthoritySnapshotMessage((event) => this.receiveSnapshot(attempt, event, 'rallar-rtc')))
            .add(this.deps.onRoomsChange((state) => {
                if (this.current(attempt)) {
                    this.adoptRoom(state, true);
                }
            }));
    }

    private async completeBootstrap(attempt: RelicHuntersRuntime.Attempt): Promise<void> {
        if (!this.current(attempt)) {
            return;
        }
        this.phase('connected', {
            middlewareConnected: true,
            authenticated: true,
            wsListenerReady: true,
            roomListenerReady: true,
            lastError: undefined,
            ...toRelicRoomDiagnostics(this.connection, this.deps.authorityStatus(), true)
        });
        if (!this.current(attempt)) {
            return;
        }
        this.installRoomListeners();
        if (!this.current(attempt)) {
            return;
        }
        this.stopSnapshotRepair = startRepeating({
            timers: this.deps.timers,
            intervalMs: SNAPSHOT_REPAIR_INTERVAL_MS,
            firstRun: 'after-interval',
            run: () => this.publishSnapshotRepair()
        });
        this.entryChanged(this.deps.roomEntry.getState());
        if (this.current(attempt)) {
            await this.hydrateRoom('bootstrap');
        }
    }

    private adoptRoom(state: RallarRoomState, hydrate: boolean): void {
        const attempt = this.attempt();
        if (!attempt) {
            return;
        }
        const member = state.currentRoom?.members.find((entry) =>
            entry.principalId === attempt.session.clientId && entry.status === 'active'
        );
        const participation: RelicHuntersRuntime.Connection['participation'] = member
            ? (member.role === 'spectator' ? 'spectator' : 'player')
            : undefined;
        const roleChanged = participation !== this.connection.participation;
        const changed = state.currentRoomId !== this.connection.roomId;
        if (changed || roleChanged) {
            this.roomGeneration++;
            this.snapshotRequest++;
            this.roundRepair.clear();
        }
        const next = {
            ...this.connection,
            rooms: state.rooms,
            participation,
            onlinePlayerCount:
                state.members.filter((member) =>
                    member.status === 'active' && member.role !== 'spectator' && member.isOnline
                ).length,
            roomId: state.currentRoomId,
            snapshot: changed ? undefined : this.connection.snapshot,
            roundTransition: changed ? undefined : this.connection.roundTransition,
            lastHunterEvent: changed || roleChanged ? undefined : this.connection.lastHunterEvent
        };
        this.publish({
            ...next,
            diagnostics: {
                ...next.diagnostics,
                ...toRelicRoomDiagnostics(next, this.deps.authorityStatus()),
                lastSnapshotSource: changed ? undefined : next.diagnostics.lastSnapshotSource,
                commandInFlight: changed || roleChanged ? undefined : next.diagnostics.commandInFlight
            }
        });
        if (
            !this.current(attempt) || this.connection.roomId !== state.currentRoomId ||
            (!changed && !roleChanged) || !this.connection.diagnostics.middlewareConnected
        ) {
            return;
        }
        this.installRoomListeners();
        if (hydrate && state.currentRoomId && this.current(attempt) && this.connection.roomId === state.currentRoomId) {
            void this.hydrateRoom('room-hydration');
        }
    }

    private installRoomListeners(): void {
        this.roomListeners?.unsubscribe();
        const attempt = this.attempt();
        if (!attempt?.roomId) {
            return;
        }
        const listeners = this.deps.subscriptions();
        this.roomListeners = listeners;
        const recovery = new ThrottledFlush({
            timers: this.deps.timers,
            write: async () => {
                if (this.roomListeners === listeners && this.current(attempt, true)) {
                    await this.hydrateRoom('resync-recovery');
                }
            }
        }, { minIntervalMs: 0, firstMarkDelayMs: 0 });
        const changed = () => {
            void recovery.mark(true);
        };
        listeners.add(() => {
            void recovery.stop();
        });
        listeners.add(this.deps.onSnapshotRecovery(changed));
        listeners.add(this.deps.onRoundTransitionMessage(attempt.roomId, {
            onTransition: (event) => this.acceptRoundTransition(attempt, event),
            onResyncRequired: changed
        }));
        if (!this.current(attempt, true)) {
            return;
        }
        listeners.add(this.deps.onHunterEventMessage(attempt.roomId, {
            principalId: attempt.session.clientId,
            playerId: this.connection.playerId ?? attempt.session.sessionId,
            onEvent: (event) => this.acceptHunterEvent(attempt, event)
        }));
    }

    private acceptRoundTransition(attempt: RelicHuntersRuntime.Attempt, event: RelicRoundTransitionEvent): void {
        if (!this.current(attempt, true)) {
            return;
        }
        const snapshot = this.connection.snapshot;
        if (snapshot && snapshot.createdAtEpochMs !== event.createdAtEpochMs) {
            return;
        }
        this.publish({
            roundTransition: event,
            diagnostics: toRelicRoundTransitionDiagnostics(this.connection.diagnostics, event)
        });
    }

    private acceptHunterEvent(attempt: RelicHuntersRuntime.Attempt, event: RelicHunterEvent): void {
        if (!this.current(attempt, true)) {
            return;
        }
        const feedback = acceptRelicHunterFeedback(this.connection, event);
        if (feedback) {
            this.publish(feedback);
        }
    }

    private receiveSnapshot(
        attempt: RelicHuntersRuntime.Attempt,
        event: RelicServerEvent,
        source: RelicSnapshotSource
    ): void {
        if (!this.current(attempt)) {
            return;
        }
        const snapshot = decodeRelicSnapshotPayload(event).right;
        if (snapshot && this.connection.roomId) {
            this.acceptSnapshot(snapshot, source, this.connection.roomId);
        }
    }

    private acceptSnapshot(snapshot: RelicPublicSnapshot, source: RelicSnapshotSource, roomId: string): boolean {
        const attempt = this.attempt();
        if (!attempt || attempt.roomId !== roomId) {
            return false;
        }
        if (source === 'rallar-rtc' && (snapshot.tournament !== null || this.connection.snapshot?.tournament != null)) {
            return false;
        }
        const previousPlayerId = this.connection.playerId;
        const acceptance = classifyRelicSnapshotAcceptance({
            current:
                source !== 'rallar-rtc' && snapshot.tournament !== null && this.connection.snapshot?.tournament == null
                    ? undefined
                    : this.connection.snapshot,
            candidate: snapshot,
            expectedRoomId: roomId,
            allowSemanticRegression: source === 'rest-reset'
        });
        if (!acceptance.accepted) {
            this.diagnose(
                toIgnoredRelicSnapshotDiagnostics({
                    diagnostics: this.connection.diagnostics,
                    snapshot,
                    source,
                    reason: acceptance.reason
                })
            );
            return false;
        }
        this.publish({
            snapshot,
            ...expireRelicHunterFeedback(this.connection, snapshot),
            diagnostics: toAcceptedRelicSnapshotDiagnostics({
                state: this.connection,
                authority: this.deps.authorityStatus(),
                snapshot,
                source,
                nowEpochMs: this.deps.timers.nowMs()
            })
        });
        if (!this.current(attempt, true) || this.connection.snapshot !== snapshot) {
            return false;
        }
        if (source !== 'rallar-rtc' && snapshot.tournament === null) {
            this.publishSnapshotRepair();
        }
        this.roundRepair.observe(snapshot);
        if (previousPlayerId !== this.connection.playerId) {
            this.installRoomListeners();
        }
        if (this.current(attempt, true)) {
            this.entryChanged(this.deps.roomEntry.getState());
        }
        return true;
    }

    private async hydrateRoom(source: RelicSnapshotSource): Promise<void> {
        const attempt = this.attempt();
        if (!attempt?.roomId) {
            return;
        }
        const roomId = attempt.roomId;
        const request = ++this.snapshotRequest;
        const refreshesConnection = source === 'bootstrap' || source === 'room-hydration';
        try {
            if (this.admission.hasPending(attempt.roomId, attempt.session.sessionId)) {
                await this.deps.withParticipationLock(
                    attempt.roomId,
                    attempt.session.sessionId,
                    () => this.admission.reconcile(roomId, attempt.session.sessionId)
                );
                if (!this.current(attempt, true) || request !== this.snapshotRequest) {
                    return;
                }
            }
            const existing = await this.deps.fetchSnapshot(attempt.roomId);
            if (!this.current(attempt, true) || request !== this.snapshotRequest) {
                return;
            }
            const snapshot = existing ?? (this.connection.participation === 'player'
                ? await this.deps.initializeGame(attempt.roomId)
                : undefined);
            if (!this.current(attempt, true) || request !== this.snapshotRequest) {
                return;
            }
            if (snapshot) {
                this.acceptSnapshot(snapshot, source, attempt.roomId);
            }
            else if (source === 'room-hydration') {
                this.publish({ snapshot: undefined });
            }
            if (!this.current(attempt, true) || request !== this.snapshotRequest) {
                return;
            }
            this.finishHydration(refreshesConnection);
        }
        catch (error) {
            if (!this.current(attempt, true) || request !== this.snapshotRequest) {
                return;
            }
            const message = toError(error).message;
            if (refreshesConnection) {
                this.phase('degraded', { snapshotReady: !!this.connection.snapshot, lastError: message }, {
                    error: message
                });
            }
            else {
                this.diagnose({ lastError: message });
            }
        }
    }

    private publishSnapshotRepair(): void {
        const attempt = this.attempt();
        const snapshot = this.connection.snapshot;
        if (
            this.connection.participation !== 'player' || !attempt?.roomId || !snapshot ||
            snapshot.roomId !== attempt.roomId || snapshot.tournament !== null
        ) {
            return;
        }
        void this.deps.publishRtcSnapshot(snapshot).catch((error) =>
            this.snapshotRepairFailed(attempt, toError(error))
        );
    }

    private snapshotRepairFailed(attempt: RelicHuntersRuntime.Attempt, error: Error): void {
        if (this.current(attempt, true)) {
            this.diagnose({ lastError: `RTC snapshot sync failed: ${error.message}` });
        }
    }

    private async authenticate(input: RelicAuthentication): Promise<void> {
        this.invalidateConnection();
        const generation = this.generation;
        this.phase('authenticating', { authenticated: false, middlewareConnected: false, lastError: undefined }, {
            error: undefined
        });
        if (!this.active || this.generation !== generation) {
            return;
        }
        try {
            const session = input.mode === 'login'
                ? await this.deps.login(input.username, input.password)
                : await this.deps.register(input.username, input.password, input.displayName);
            if (!this.active || !sameSession(this.deps.restoreSession(), session)) {
                return;
            }
            const authenticated = {
                generation: this.generation,
                roomGeneration: this.roomGeneration,
                session,
                roomId: this.connection.roomId
            };
            this.publish({ session });
            if (this.current(authenticated)) {
                await this.connect();
            }
        }
        catch (error) {
            if (!this.active || this.generation !== generation) {
                return;
            }
            const message = toError(error).message;
            this.phase('error', { lastError: message }, { error: message });
        }
    }

    private async logout(): Promise<void> {
        this.signedOut();
        try {
            await this.deps.logout();
        }
        finally {
            if (this.active && !this.deps.restoreSession()) {
                this.signedOut();
            }
        }
    }

    private async refreshRooms(): Promise<void> {
        const attempt = this.attempt();
        if (!attempt || this.isDisconnected()) {
            return;
        }
        const request = ++this.roomRefreshRequest;
        this.publish({
            directory: { ...this.connection.directory, status: 'loading', error: undefined },
            error: this.connection.snapshot ? this.connection.error : undefined
        });
        if (!this.current(attempt) || request !== this.roomRefreshRequest) {
            return;
        }
        try {
            const state = await this.deps.refreshRooms();
            if (!this.current(attempt) || request !== this.roomRefreshRequest) {
                return;
            }
            this.adoptRoom(state, true);
            if (this.current(attempt, true) && request === this.roomRefreshRequest && !this.connection.snapshot) {
                await this.hydrateRoom('room-hydration');
            }
            if (this.current(attempt) && request === this.roomRefreshRequest) {
                await this.deps.directory.refresh();
            }
        }
        catch (error) {
            if (this.current(attempt) && request === this.roomRefreshRequest) {
                const message = toError(error).message;
                this.publish({
                    directory: { ...this.connection.directory, status: 'error', error: message },
                    error: this.connection.snapshot ? this.connection.error : message
                });
            }
        }
    }

    private async createRoom(
        joinMode: GroupJoinMode,
        directoryListing: GroupDirectoryListing | undefined
    ): Promise<GroupSnapshot | undefined> {
        if (this.blocksRoomChange()) {
            this.operationFailed(new Error('Use Leave expedition before creating another room.'));
            return undefined;
        }
        const attempt = this.attempt();
        if (!attempt || !this.connection.diagnostics.middlewareConnected) {
            return undefined;
        }
        this.deps.roomEntry.cancel();
        if (!this.current(attempt)) {
            return;
        }
        this.phase('joining-room', { lastError: undefined }, { error: undefined });
        if (!this.current(attempt)) {
            return;
        }
        const displayName = createRelicRoomName(
            this.deps.createRoomNameSeed(),
            this.connection.rooms.map((room) => room.name)
        );
        let snapshot: GroupSnapshot;
        try {
            snapshot = await this.deps.createRoom(displayName, joinMode, directoryListing);
        }
        catch (error) {
            if (!this.current(attempt)) {
                return undefined;
            }
            const failure = toError(error);
            const admitted = toCreatedRelicRoomSnapshot(failure);
            if (!admitted) {
                this.operationFailed(failure);
                throw error;
            }
            snapshot = admitted;
            this.publish({
                error:
                    'The new expedition room was created, but leaving the previous room failed. Your membership there remains.'
            });
        }
        if (!this.current(attempt)) {
            return undefined;
        }
        const completed = await this.finishRoomChange(attempt, snapshot.group.groupId);
        return completed ? snapshot : undefined;
    }

    private blocksRoomChange(): boolean {
        return this.connection.diagnostics.commandInFlight !== undefined ||
            this.admission.blocksDeparture(this.connection);
    }

    private async joinRoom(roomId: string, participation: 'preserve' | 'player' | 'spectator'): Promise<void> {
        if (this.isDisconnected()) {
            return;
        }
        if (
            this.blocksRoomChange() && (this.connection.diagnostics.commandInFlight !== undefined ||
                participation === 'spectator' || roomId !== this.connection.roomId)
        ) {
            this.operationFailed(new Error(UNFINISHED_EXPEDITION));
            return;
        }
        const attempt = this.attempt();
        if (!attempt) {
            return;
        }
        this.deps.roomEntry.cancel();
        if (!this.current(attempt)) {
            return;
        }
        this.phase('joining-room', { lastError: undefined }, { error: undefined });
        if (!this.current(attempt)) {
            return;
        }
        try {
            await this.deps.joinRoom(roomId, participation);
            if (this.current(attempt)) {
                await this.finishRoomChange(attempt, roomId);
            }
        }
        catch (error) {
            if (this.current(attempt)) {
                this.operationFailed(toError(error));
            }
        }
    }

    private async joinAsPlayer(): Promise<void> {
        if (!this.connection.roomId || this.connection.participation !== 'spectator') {
            return;
        }
        if (
            this.connection.snapshot &&
            (this.connection.snapshot.phase !== 'lobby' && this.connection.snapshot.phase !== 'finished' ||
                this.connection.snapshot.phase === 'lobby' &&
                    this.connection.snapshot.players.length >= RELIC_EXPEDITION_CAPACITY)
        ) {
            return;
        }
        await this.joinRoom(this.connection.roomId, 'player');
    }

    private depart(leaveRoom: boolean): Promise<void> {
        const attempt = this.attempt();
        if (!attempt?.roomId || this.isDisconnected()) {
            return Promise.resolve();
        }
        return this.departures.run(
            `${attempt.generation}:${attempt.roomGeneration}`,
            () => this.finishDeparture(attempt, leaveRoom)
        );
    }

    private async finishDeparture(attempt: RelicHuntersRuntime.Attempt, leaveRoom: boolean): Promise<void> {
        if (this.connection.diagnostics.commandInFlight) {
            this.operationFailed(new Error('Wait for the current expedition command before leaving.'));
            return;
        }
        this.leavingRoom = leaveRoom;
        this.diagnose({ commandInFlight: LEAVE_IN_FLIGHT });
        try {
            await this.deps.withParticipationLock(attempt.roomId ?? '', attempt.session.sessionId, async () => {
                if (!this.current(attempt, true)) {
                    return;
                }
                await this.withdrawExpedition(attempt);
                if (leaveRoom && attempt.roomId && this.current(attempt, true)) {
                    await this.deps.leaveRoom(attempt.roomId);
                    if (this.current(attempt)) {
                        this.adoptRoom(this.deps.roomState(), false);
                    }
                }
            });
        }
        catch (error) {
            if (this.current(attempt, true)) {
                this.operationFailed(toError(error));
            }
        }
        finally {
            if (this.current(attempt, true) && this.connection.diagnostics.commandInFlight === LEAVE_IN_FLIGHT) {
                this.diagnose({ commandInFlight: undefined });
            }
            if (this.current(attempt)) {
                this.leavingRoom = false;
                this.entryChanged(this.deps.roomEntry.getState());
            }
        }
    }

    /** Membership may be removed only after the game authority confirms withdrawal, not after WS admission. */
    private async withdrawExpedition(attempt: RelicHuntersRuntime.Attempt): Promise<void> {
        if (!attempt.roomId || this.connection.participation !== 'player') {
            return;
        }
        if (!this.connection.snapshot) {
            throw new Error('Expedition state is not ready. Refresh before leaving.');
        }
        const snapshot = await this.admission.withdraw(
            { roomId: attempt.roomId, session: attempt.session },
            () => this.current(attempt, true)
        );
        if (!this.current(attempt, true)) {
            return;
        }
        if (!snapshot) {
            throw new Error('Expedition state is not ready. Refresh before leaving.');
        }
        this.acceptSnapshot(snapshot, 'rest-command', attempt.roomId);
        if (
            this.connection.snapshot?.createdAtEpochMs !== snapshot.createdAtEpochMs ||
            hasUnfinishedRelicParticipation(this.connection.snapshot, this.connection.playerId)
        ) {
            throw new Error('Expedition changed while leaving. Stay in the room and try again.');
        }
        this.phase('ready', { snapshotReady: true, lastError: undefined }, { error: undefined });
    }

    private async finishRoomChange(attempt: RelicHuntersRuntime.Attempt, roomId: string): Promise<boolean> {
        if (!this.current(attempt)) {
            return false;
        }
        const presence = await this.deps.waitForPresence(roomId, {
            expect: { sessionIds: [attempt.session.sessionId] },
            signal: this.bootstrap?.signal,
            timeoutMs: 10_000
        });
        if (!this.current(attempt)) {
            return false;
        }
        if (presence.status !== 'ready') {
            this.operationFailed(
                new Error('Room admission succeeded, but presence is not ready. Try entering the room again.')
            );
            return false;
        }
        this.adoptRoom(this.deps.roomState(), false);
        const joined = {
            ...attempt,
            roomId,
            roomGeneration: this.roomGeneration,
            participation: this.connection.participation
        };
        if (!this.current(joined, true)) {
            return false;
        }
        await this.hydrateRoom('room-hydration');
        if (!this.current(joined, true)) {
            return false;
        }
        this.phase(this.connection.snapshot || this.connection.participation === 'spectator' ? 'ready' : 'degraded', {
            ...toRelicRoomDiagnostics(this.connection, this.deps.authorityStatus()),
            lastHydratedAtEpochMs: this.deps.timers.nowMs(),
            lastError: this.connection.snapshot || this.connection.participation === 'spectator'
                ? undefined
                : 'No current relic snapshot accepted for room.'
        });
        return this.current(joined, true);
    }

    private operationFailed(error: Error): void {
        const message = error.message;
        this.phase('error', { lastError: message }, { error: message });
    }

    private sendRematchCommand(input: RelicRematchDraft): Promise<void> {
        const draft = createRelicRematchDraft({
            snapshot: this.connection.snapshot,
            room: this.deps.roomState().currentRoom,
            sessionId: this.connection.session?.sessionId,
            now: this.deps.timers.nowMs(),
            request: input
        });
        return draft ? this.sendCommand(draft) : Promise.resolve();
    }

    private async sendCommand(input: RelicCommandDraft): Promise<void> {
        const attempt = this.attempt();
        if (
            !attempt?.roomId || this.isDisconnected() || this.connection.participation !== 'player' ||
            this.connection.diagnostics.commandInFlight !== undefined
        ) {
            return;
        }
        const key = input.kind;
        if (input.kind !== 'join-expedition' && this.admission.hasPending(attempt.roomId, attempt.session.sessionId)) {
            return;
        }
        this.publish({
            error: undefined,
            diagnostics: { ...this.connection.diagnostics, commandInFlight: key, lastError: undefined }
        });
        if (!this.current(attempt, true)) {
            return;
        }
        try {
            if (input.kind === 'start-expedition') {
                const room = this.deps.roomState().currentRoom;
                if (room && readGroupSessionSchedule(room.group.metadata)?.liveStandby) {
                    await startScheduledGameplay({
                        room: room.group,
                        session: attempt.session,
                        isCurrent: () => this.current(attempt, true)
                    });
                    if (!this.current(attempt, true)) {
                        return;
                    }
                }
            }
            const outcome = await deliverRelicCommand({
                dependencies: this.deps,
                participation: this.admission,
                draft: input,
                attempt: { ...attempt, roomId: attempt.roomId },
                isCurrent: () => this.current(attempt, true)
            });
            if (outcome === undefined || !this.current(attempt, true)) {
                return;
            }
            if (outcome.transport === 'rest' && outcome.snapshot) {
                this.acceptSnapshot(
                    outcome.snapshot,
                    outcome.operation === 'reset' ? 'rest-reset' : 'rest-command',
                    attempt.roomId
                );
            }
            if (!this.current(attempt, true)) {
                return;
            }
            const result = toRelicCommandPhase(outcome, !!this.connection.snapshot);
            this.phase(
                result.phase,
                { ...result.patch, lastHydratedAtEpochMs: this.deps.timers.nowMs() },
                { error: result.error || this.connection.error }
            );
        }
        catch (error) {
            this.commandFailed(attempt, input, toError(error));
        }
        finally {
            if (this.current(attempt, true) && this.connection.diagnostics.commandInFlight === key) {
                this.diagnose({ commandInFlight: undefined });
            }
        }
    }

    private commandFailed(attempt: RelicHuntersRuntime.Attempt, input: RelicCommandDraft, error: Error): void {
        if (!this.current(attempt, true)) {
            return;
        }
        if (
            input.kind === 'continue-review' && error.message.includes('There is no review to continue') &&
            this.connection.snapshot?.phase !== 'review'
        ) {
            this.phase('ready', { snapshotReady: !!this.connection.snapshot, lastError: undefined });
            return;
        }
        this.phase('degraded', { lastError: error.message }, { error: error.message });
    }

    private finishHydration(refreshesConnection: boolean): void {
        if (refreshesConnection) {
            this.phase(this.connection.snapshot ? 'ready' : 'connected', {
                ...toRelicRoomDiagnostics(this.connection, this.deps.authorityStatus()),
                lastError: undefined
            });
        }
        else {
            this.diagnose({ lastError: undefined });
        }
    }
}

function sameSession(left: AuthSession | undefined, right: AuthSession): boolean {
    return left?.sessionId === right.sessionId && left?.clientId === right.clientId;
}
