import {
    decodeRelicSnapshotPayload,
    hasUnfinishedRelicParticipation,
    type RelicActionInput,
    type RelicCharacterId,
    type RelicCommand,
    type RelicHunterEvent,
    type RelicPlannedRound,
    type RelicPublicSnapshot,
    type RelicRoundTransitionEvent,
    type RelicServerEvent
} from '@relic-hunters/mod.ts';
import { relicPlayerId } from '@relic-hunters/src/relic-tournament-participation.ts';
import { isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import type { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import { watchPageInterruption } from '@shared-web/browser/connection/server-clock/watch-page-interruption.ts';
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
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { RallarRoomMove } from '@shared-web/browser/rooms/move/rallar-room-move.ts';
import type { RallarRecentRooms } from '@shared-web/browser/rooms/recent-rooms/rallar-recent-rooms.ts';
import { isSameAuthSession } from '@shared-web/browser/session/resolve-tab-session-change.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupDirectoryListing } from '@shared/api/group-directory/group-directory-listing.ts';
import type { GroupJoinMode, GroupSnapshot } from '@shared/api/group-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import type { RallarGameAuthorityClientStatus } from '@shared/rallar-game/mod.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    createInitialRelicRuntimeDiagnostics,
    LEAVE_IN_FLIGHT,
    toAcceptedRelicSnapshotDiagnostics,
    toDisconnectedRelicDiagnostics,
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
import { isRelicDisconnected, type RelicHuntersRuntimePhase } from './runtime/is-relic-disconnected.ts';
import type { RelicServerClock } from './runtime/read-relic-round-clock.ts';
import {
    createRelicRematchDraft,
    type RelicCommandDraft,
    type RelicRematchDraft
} from './runtime/relic-command-draft.ts';
import { acceptsRelicPlayer, RelicExpeditionParticipation } from './runtime/relic-expedition-participation.ts';
import {
    acceptRelicHunterFeedback,
    expireRelicHunterFeedback,
    toFailedRelicCommandFeedback
} from './runtime/relic-hunter-feedback.ts';
import { RelicRoundDeadlineRepair } from './runtime/relic-round-deadline-repair.ts';
import { RelicTabReturn, UNFINISHED_EXPEDITION } from './runtime/relic-tab-return.ts';
import { subscribeRelicRoom, type RelicRoomSubscription } from './runtime/subscribe-relic-room.ts';
import { toCreatedRelicRoomSnapshot } from './runtime/to-created-relic-room-snapshot.ts';
import { toRelicRoomConnection } from './runtime/to-relic-room-connection.ts';
import { NO_EXPEDITION, toSignedOutRelicConnection } from './runtime/to-signed-out-relic-connection.ts';
import type { RelicWsCommandDelivery } from './send-relic-ws-command.ts';
import { toFailedRelicCommandPhase, toRelicCommandPhase, type RelicCommandResult } from './to-relic-command-phase.ts';

const SNAPSHOT_REPAIR_INTERVAL_MS = 2_000;

interface RelicAuthentication {
    readonly mode: 'login' | 'register';
    readonly username: string;
    readonly password: string;
    readonly displayName: string | undefined;
}

export namespace RelicHuntersRuntime {
    export type SessionStart = Pick<RallarStartResult, 'session' | 'connected' | 'roomState'>;

    export interface Dependencies
        extends
            RelicExpeditionParticipation.Dependencies,
            RelicTabReturn.Dependencies,
            RelicRoomSubscription.Dependencies {
        readonly serverClock: RelicServerClock;
        readonly roomMove: RallarRoomMove;
        readonly recentRooms: RallarRecentRooms;
        readonly directory: RallarRoomDirectory;
        readonly timers: Timers;
        start(options: RallarStartOptions): Promise<RelicHuntersRuntime.SessionStart>;
        subscriptions(): RallarSubscriptionScope;
        login(username: string, password: string): Promise<AuthSession>;
        register(username: string, password: string, displayName?: string): Promise<AuthSession>;
        logout(): Promise<void>;
        onAuthChange(listener: RallarAuthChangeListener): RallarUnsubscribe;
        readonly activity: Pick<BrowserActivity, 'isActive' | 'onChange'>;
        roomState(): RallarRoomState;
        refreshRooms(): Promise<RallarRoomState>;
        waitForPresence(roomId: string, options: RallarRoomPresenceWaitOptions): Promise<RallarRoomPresenceWaitResult>;
        onRoomsChange(handler: (state: RallarRoomState) => void): RallarUnsubscribe;
        onSnapshotMessage(handler: (event: RelicServerEvent) => void): RallarUnsubscribe;
        onAuthoritySnapshotMessage(handler: (event: RelicServerEvent) => void): RallarUnsubscribe;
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
        readonly serverClock: RelicServerClock;
        readonly participation: 'player' | 'spectator' | undefined;
        readonly onlinePlayerCount: number;
        readonly session: AuthSession | undefined;
        readonly playerId: string | undefined;
        readonly connectionState: RelicHuntersRuntimePhase;
        /** A command sent now is not dropped: none is pending, and the page has read the game since it connected. */
        readonly canCommand: boolean;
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
        /** Takes the results a guest still read after its seat had ended off the screen. */
        closeResults(): void;
        takeKeeper(): Promise<RelicCommandResult>;
        joinExpedition(characterId?: RelicCharacterId): Promise<RelicCommandResult>;
        startExpedition(): Promise<RelicCommandResult>;
        setRematchReady(ready: boolean, characterId: RelicCharacterId): Promise<RelicCommandResult>;
        startRematch(): Promise<RelicCommandResult>;
        setRematchRoundLimit(timeLimitMs: number): Promise<RelicCommandResult>;
        /** `planned` is of the snapshot the plan was made on, which may be older than the runtime's. */
        submitAction(action: RelicActionInput, planned: RelicPlannedRound): Promise<RelicCommandResult>;
        forceResolveRound(): Promise<RelicCommandResult>;
        pickupRelic(relicId: string): Promise<RelicCommandResult>;
        continueReview(): Promise<RelicCommandResult>;
        setRoundLimit(timeLimitMs: number): Promise<RelicCommandResult>;
        resetExpedition(): Promise<RelicCommandResult>;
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
    private readonly tabReturn: RelicTabReturn;
    private leavingRoomId: string | undefined;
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
        this.tabReturn = new RelicTabReturn(deps, this.returnPage());
        this.roundRepair = new RelicRoundDeadlineRepair({
            timers: deps.timers,
            serverClock: deps.serverClock,
            refresh: () => this.hydrateRoom('timeout-repair')
        }, { intervalMs: SNAPSHOT_REPAIR_INTERVAL_MS });
        const session = deps.restoreSession();
        this.connection = {
            roomMove: deps.roomMove,
            roomEntry: deps.roomEntry,
            recentRooms: deps.recentRooms,
            serverClock: deps.serverClock,
            session,
            playerId: session?.sessionId,
            connectionState: session ? 'connecting' : 'signed-out',
            canCommand: false,
            diagnostics: createInitialRelicRuntimeDiagnostics(session),
            error: undefined,
            ...NO_EXPEDITION,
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
        this.tabReturn.start(lifecycle);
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
            reconnect: () => this.tabReturn.resume(),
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
            leaveRoom: async () => {
                this.tabReturn.leaveRoomUntold();
                await this.depart(true);
            },
            leaveExpedition: () => this.depart(false),
            closeResults: () => this.publish(NO_EXPEDITION),
            takeKeeper: () => this.sendCommand({ kind: 'take-keeper' }),
            joinExpedition: (characterId) => this.sendCommand({ kind: 'join-expedition', characterId }),
            startExpedition: () => this.sendCommand({ kind: 'start-expedition' }),
            setRematchReady: (ready, characterId) =>
                this.sendRematchCommand({ kind: 'set-rematch-ready', ready, characterId }),
            startRematch: () => this.sendRematchCommand({ kind: 'start-rematch' }),
            setRematchRoundLimit: (timeLimitMs) =>
                this.sendRematchCommand({ kind: 'set-rematch-round-limit', timeLimitMs }),
            submitAction: (action, planned) => this.sendCommand({ kind: 'submit-action', ...planned, action }),
            forceResolveRound: () => this.sendCommand({ kind: 'force-resolve-round' }),
            pickupRelic: (relicId) => this.sendCommand({ kind: 'pickup-relic', relicId }),
            continueReview: () => this.sendCommand({ kind: 'continue-review' }),
            setRoundLimit: (timeLimitMs) => this.sendCommand({ kind: 'set-round-limit', timeLimitMs }),
            resetExpedition: () => this.sendCommand({ kind: 'reset-expedition' })
        };
    }

    private publish(patch: Partial<RelicHuntersRuntime.Connection>): void {
        const next = { ...this.connection, ...patch };
        this.connection = {
            ...next,
            canCommand: this.admission.canCommand(next),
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
            this.signedOut(state);
            return;
        }
        if (isSameAuthSession(this.connection.session, state.session)) {
            return;
        }
        this.invalidateConnection();
        const generation = this.generation;
        this.publish({
            session: state.session,
            connectionState: 'connecting',
            diagnostics: createInitialRelicRuntimeDiagnostics(state.session),
            ...NO_EXPEDITION
        });
        if (this.active && this.generation === generation) {
            void this.connect();
        }
    }

    private entryChanged(state: RallarRoomEntry.State): void {
        if (!this.connectedAttempt() || state.status !== 'pending') {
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
            this.publish({ error: undefined });
            void this.deps.roomEntry.resume();
        }
    }

    private blocksEntry({ destination }: RallarRoomEntry.State): boolean {
        return this.blocksRoom(destination?.roomRef.groupId, destination?.participation);
    }

    private blocksRoom(roomId: string | undefined, participation: string | undefined): boolean {
        return this.blocksRoomChange() &&
            (this.connection.diagnostics.commandInFlight !== undefined || participation === 'spectator' ||
                roomId !== this.connection.roomId);
    }

    private signedOut(ended?: RallarAuthState): void {
        this.invalidateConnection();
        this.publish(toSignedOutRelicConnection(this.connection, ended));
        // An ended connection stopped it; it captures the invitations opened while signed out.
        this.deps.roomEntry.start();
    }

    private invalidateConnection(): void {
        this.generation++;
        this.leavingRoomId = undefined;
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

    /** What a player asks for while the page is disconnected cannot be done. */
    private connectedAttempt(): RelicHuntersRuntime.Attempt | undefined {
        return isRelicDisconnected(this.connection.connectionState) ? undefined : this.attempt();
    }

    private current(attempt: RelicHuntersRuntime.Attempt, requireRoom = false): boolean {
        return this.active && this.generation === attempt.generation &&
            isSameAuthSession(this.deps.restoreSession(), attempt.session) &&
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
        if (this.connection.diagnostics.middlewareConnected && isSameAuthSession(this.connection.session, session)) {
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
                this.tabReturn.resume();
                return;
            }
            this.operationFailed(toError(error));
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

    private returnPage(): RelicTabReturn.Page {
        return {
            connection: () => this.connection,
            leavingRoomId: () => this.leavingRoomId,
            showDisconnected: (disconnection) => this.showDisconnected(disconnection),
            open: (session) => {
                this.publish({ session });
                return this.connectionAttempt(session);
            },
            isCurrent: (attempt) => this.current(attempt),
            startSession: (attempt) => this.startSession(attempt),
            showConnection: async (attempt, started, error) => {
                this.publish({ error });
                this.installTransport(attempt);
                await this.showConnection(attempt, started);
            },
            leaveRoom: (attempt, roomId) => this.leaveRoomAfterReturn(attempt, roomId),
            blocksEntry: (state) => this.blocksEntry(state)
        };
    }

    private showDisconnected({ phase, error, leftRoom }: RelicTabReturn.Disconnection): void {
        this.invalidateConnection();
        this.phase(phase, toDisconnectedRelicDiagnostics(error), {
            error,
            ...(leftRoom && { roomId: undefined, snapshot: undefined, participation: undefined })
        });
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
        const { change, connection } = toRelicRoomConnection({
            connection: this.connection,
            room: state,
            clientId: attempt.session.clientId,
            authority: this.deps.authorityStatus()
        });
        if (change !== 'none') {
            this.roomGeneration++;
            this.snapshotRequest++;
            this.roundRepair.clear();
        }
        this.publish(connection);
        if (
            !this.current(attempt) || this.connection.roomId !== state.currentRoomId ||
            change === 'none' || !this.connection.diagnostics.middlewareConnected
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
        subscribeRelicRoom({
            deps: this.deps,
            listeners,
            roomId: attempt.roomId,
            principalId: attempt.session.clientId,
            playerId: this.connection.playerId ?? attempt.session.sessionId,
            isCurrent: () => this.roomListeners === listeners && this.current(attempt, true),
            recover: () => this.hydrateRoom('resync-recovery'),
            onTransition: (event) => this.acceptRoundTransition(attempt, event),
            onHunterEvent: (event) => this.acceptHunterEvent(attempt, event)
        });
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
        const { roomId, session } = attempt;
        const request = ++this.snapshotRequest;
        const refreshesConnection = source === 'bootstrap' || source === 'room-hydration' ||
            !this.connection.diagnostics.gameRead;
        try {
            if (this.admission.hasPending(roomId, session.sessionId)) {
                const reconcile = () => this.admission.reconcile(roomId, session.sessionId);
                await this.deps.withParticipationLock(roomId, session.sessionId, reconcile);
                if (!this.current(attempt, true) || request !== this.snapshotRequest) {
                    return;
                }
            }
            const existing = await this.deps.fetchSnapshot(roomId);
            if (!this.current(attempt, true) || request !== this.snapshotRequest) {
                return;
            }
            const snapshot = existing ?? (this.connection.participation === 'player'
                ? await this.deps.initializeGame(roomId)
                : undefined);
            if (!this.current(attempt, true) || request !== this.snapshotRequest) {
                return;
            }
            if (snapshot) {
                this.acceptSnapshot(snapshot, source, roomId);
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
                this.phase('degraded', { lastError: message }, { error: message });
                this.roundRepair.repeat();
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
        void this.deps.publishRtcSnapshot(snapshot).catch((error) => {
            if (this.current(attempt, true)) {
                this.diagnose({ lastError: `RTC snapshot sync failed: ${toError(error).message}` });
            }
        });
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
            if (!this.active || !isSameAuthSession(this.deps.restoreSession(), session)) {
                return;
            }
            const authenticated = this.connectionAttempt(session);
            this.publish({ session });
            if (this.current(authenticated)) {
                await this.connect();
            }
        }
        catch (error) {
            if (!this.active || this.generation !== generation) {
                return;
            }
            this.operationFailed(toError(error));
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
        const attempt = this.connectedAttempt();
        if (!attempt) {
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
        const attempt = this.connectedAttempt();
        if (!attempt || !this.connection.diagnostics.middlewareConnected) {
            return undefined;
        }
        if (this.blocksRoomChange()) {
            this.operationFailed(new Error('Use Leave expedition before creating another room.'));
            return undefined;
        }
        if (!this.startRoomChange(attempt)) {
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

    /** A listener can end the connection at either publication. */
    private startRoomChange(attempt: RelicHuntersRuntime.Attempt): boolean {
        this.deps.roomEntry.cancel();
        if (this.current(attempt)) {
            this.phase('joining-room', { lastError: undefined }, { error: undefined });
        }
        return this.current(attempt);
    }

    private async joinRoom(roomId: string, participation: 'preserve' | 'player' | 'spectator'): Promise<void> {
        const attempt = this.connectedAttempt();
        if (!attempt) {
            return;
        }
        if (this.blocksRoom(roomId, participation)) {
            this.operationFailed(new Error(UNFINISHED_EXPEDITION));
            return;
        }
        if (!this.startRoomChange(attempt)) {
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
        const { roomId, participation, snapshot } = this.connection;
        if (roomId && participation === 'spectator' && acceptsRelicPlayer(snapshot)) {
            await this.joinRoom(roomId, 'player');
        }
    }

    private depart(leaveRoom: boolean): Promise<void> {
        const attempt = this.connectedAttempt();
        if (!attempt?.roomId) {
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
        this.leavingRoomId = leaveRoom ? attempt.roomId : undefined;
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
            const failure = toError(error);
            if (leaveRoom && attempt.roomId && isTemporaryApiFailure(failure)) {
                this.tabReturn.leaveUnanswered({ roomId: attempt.roomId, clientId: attempt.session.clientId });
            }
            if (this.current(attempt, true)) {
                this.operationFailed(failure);
            }
        }
        finally {
            if (this.current(attempt, true) && this.connection.diagnostics.commandInFlight === LEAVE_IN_FLIGHT) {
                this.diagnose({ commandInFlight: undefined });
            }
            if (this.current(attempt)) {
                this.leavingRoomId = this.leavingRoomId === attempt.roomId ? undefined : this.leavingRoomId;
                this.entryChanged(this.deps.roomEntry.getState());
            }
        }
    }

    private async leaveRoomAfterReturn(
        { generation, session }: RelicHuntersRuntime.Attempt,
        roomId: string
    ): Promise<void> {
        await this.deps.withParticipationLock(roomId, session.sessionId, async () => {
            const isCurrent = () => this.active && this.generation === generation;
            await this.admission.withdraw({ roomId, session }, isCurrent);
            if (isCurrent()) {
                await this.deps.leaveRoom(roomId);
            }
        });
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
        this.phase('error', { lastError: error.message }, { error: error.message });
    }

    private sendRematchCommand(input: RelicRematchDraft): Promise<RelicCommandResult> {
        const draft = createRelicRematchDraft({
            snapshot: this.connection.snapshot,
            room: this.deps.roomState().currentRoom,
            sessionId: this.connection.session?.sessionId,
            serverClock: this.deps.serverClock,
            request: input
        });
        return draft ? this.sendCommand(draft) : Promise.resolve('interrupted');
    }

    private async sendCommand(input: RelicCommandDraft): Promise<RelicCommandResult> {
        const connected = this.connectedAttempt();
        if (!connected?.roomId || !this.admission.accepts(input.kind, this.connection)) {
            return 'interrupted';
        }
        const attempt = { ...connected, roomId: connected.roomId };
        this.publish({
            error: undefined,
            diagnostics: { ...this.connection.diagnostics, commandInFlight: input.kind, lastError: undefined }
        });
        if (!this.current(attempt, true)) {
            return 'interrupted';
        }
        try {
            const outcome = await deliverRelicCommand({
                dependencies: this.deps,
                participation: this.admission,
                draft: input,
                attempt,
                isCurrent: () => this.current(attempt, true)
            });
            if (outcome === undefined || !this.current(attempt, true)) {
                return 'interrupted';
            }
            if (outcome.transport === 'rest' && outcome.snapshot) {
                const source = outcome.operation === 'reset' ? 'rest-reset' : 'rest-command';
                this.acceptSnapshot(outcome.snapshot, source, attempt.roomId);
            }
            if (!this.current(attempt, true)) {
                return 'interrupted';
            }
            const result = toRelicCommandPhase(outcome, !!this.connection.snapshot);
            this.phase(
                result.phase,
                { ...result.patch, lastHydratedAtEpochMs: this.deps.timers.nowMs() },
                { error: result.error || this.connection.error }
            );
            return result.error === undefined ? 'accepted' : 'failed';
        }
        catch (error) {
            return this.commandFailed(attempt, input, toError(error));
        }
        finally {
            if (this.current(attempt, true) && this.connection.diagnostics.commandInFlight === input.kind) {
                this.diagnose({ commandInFlight: undefined });
            }
        }
    }

    private commandFailed(
        attempt: RelicHuntersRuntime.Attempt & { readonly roomId: string; },
        input: RelicCommandDraft,
        error: Error
    ): RelicCommandResult {
        if (!this.current(attempt, true)) {
            return 'interrupted';
        }
        const failed = toFailedRelicCommandPhase(input.kind, error, this.connection.snapshot);
        const feedback = toFailedRelicCommandFeedback(this.connection, { attempt, command: input, failed });
        this.phase(failed.phase, failed.patch, feedback);
        return failed.result;
    }

    private finishHydration(refreshesConnection: boolean): void {
        this.roundRepair.observe(this.connection.snapshot);
        if (refreshesConnection) {
            this.phase(this.connection.snapshot ? 'ready' : 'connected', {
                ...toRelicRoomDiagnostics(this.connection, this.deps.authorityStatus()),
                gameRead: true,
                lastError: undefined
            }, this.connection.connectionState === 'degraded' ? { error: undefined } : {});
        }
        else {
            this.diagnose({ lastError: undefined });
        }
    }
}
