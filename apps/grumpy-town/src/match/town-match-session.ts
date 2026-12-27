import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import { readRoomTimeline, type RoomTimeline } from '@shared/api/group-deadlines/room-timeline.ts';
import type { RallarGroupDirectorAppointmentEligibility } from '@shared/api/group-director.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import type { PracticeInput } from '../practice-rules.ts';
import type { TownMatchCheckpoints } from './agreement/match-checkpoints.ts';
import { TownMatchExchange } from './agreement/town-match-exchange.ts';
import { writeGuestRoundClock } from './guest-round-clock.ts';
import { isTownMatchReloadSafePoint } from './is-town-match-reload-safe-point.ts';
import { computeTownMatchExtension } from './match-extension.ts';
import type { TownMatchAction } from './match-protocol.ts';
import { TownMatchConnection } from './realtime/town-match-connection.ts';
import { TownMatchFrames } from './realtime/town-match-frames.ts';
import { TownMatchLivePoses } from './realtime/town-match-live-poses.ts';
import { TownMatchTransport } from './realtime/town-match-transport.ts';
import { TownMatchRoom } from './town-match-room.ts';
import { TownMatchRound } from './town-match-round.ts';
import { computeTownMatchStart, TOWN_MATCH_RATE, type TownMatchState } from './town-match.ts';

export namespace TownMatchSession {
    export type Intent =
        | Exclude<TownMatchAction, { readonly kind: 'ready'; }>
        | { readonly kind: 'ready'; readonly ready: boolean; };
    export interface Dependencies {
        readonly browser: Pick<
            RallarFacade,
            | 'compareDeadline'
            | 'deadlineAfter'
            | 'director'
            | 'messages'
            | 'rtc'
            | 'realtime'
            | 'rooms'
            | 'session'
            | 'isConnected'
            | 'ws'
        >;
        readonly timers: Timers;
        readonly subtle: Pick<SubtleCrypto, 'digest'>;
        readonly newMatchId: () => string;
    }
    export interface View {
        readonly match: TownMatchState | undefined;
        readonly localId: string | undefined;
        readonly isDirector: boolean;
        readonly available: boolean;
        readonly recovering: boolean;
        readonly waitingForLobbyPeers: boolean;
        /** The host's page has started the round, and the others have not confirmed it yet. */
        readonly isStartPending: boolean;
        /** The players this page counts as present, before the others confirm that. */
        readonly presentIds: readonly string[];
        readonly observing: boolean;
        readonly interruption: string | undefined;
        readonly inputGeneration: number;
        readonly error: string;
        readonly appointmentEligibility: RallarGroupDirectorAppointmentEligibility;
        readonly appointing: boolean;
        /** This host does not confirm its new lobby yet, because the others may still bring a match. */
        readonly holdsLobby: boolean;
        readonly livePoses: TownMatchLivePoses.Sample | undefined;
        readonly liveSend: TownMatchTransport.LiveSend;
        /** Carrier of the last authenticated control frame received by this host, not an acknowledgement. */
        readonly inputTransport: 'rtc' | 'ws' | 'none';
    }
}

/** One room's authenticated match transport, director simulation and committed presentation state. */
export class TownMatchSession {
    private readonly subscriptions = new SubscriptionScope();
    private readonly changes = new SynchronousNotifications<void>((error) =>
        console.error('Match listener failed', error)
    );
    private readonly lifetime = new AbortController();
    private readonly transport: TownMatchTransport;
    private readonly room: TownMatchRoom;
    private readonly round: TownMatchRound;
    private readonly connection: TownMatchConnection;
    private readonly frames: TownMatchFrames;
    private readonly exchange: TownMatchExchange;
    private clockWrite: Promise<void> | undefined;
    private lastInput = 0;
    private lastExchange = 0;
    private readonly dependencies: TownMatchSession.Dependencies;
    readonly roomRef: GroupRef;

    constructor(dependencies: TownMatchSession.Dependencies, roomRef: GroupRef) {
        this.dependencies = dependencies;
        this.roomRef = roomRef;
        this.transport = new TownMatchTransport({
            timers: dependencies.timers,
            messages: dependencies.browser.messages.room<string>({
                roomRef,
                topicId: 'app.grumpy-town.match',
                typeId: 'grumpy-town.match.frame',
                purpose: 'notification',
                access: 'members'
            }),
            realtime: dependencies.browser.realtime.room<string>({ roomRef, waitForReady: false })
        });
        this.room = new TownMatchRoom(dependencies, roomRef);
        const signal = this.lifetime.signal;
        this.round = new TownMatchRound(dependencies, this.room, signal);
        this.connection = new TownMatchConnection({
            dependencies,
            room: this.room,
            round: this.round,
            transport: this.transport,
            signal,
            changes: this.changes
        });
        this.frames = new TownMatchFrames(
            dependencies,
            roomRef,
            this.round,
            this.connection,
            this.transport,
            signal,
            this.changes
        );
        this.exchange = new TownMatchExchange(dependencies, this.round, this.connection, this.frames);
    }

    start(): void {
        this.transport.start((reception) => this.frames.receive(reception));
        this.subscriptions.add(this.dependencies.browser.ws.onLifecycle((event) => {
            if (event.kind === 'close' || event.kind === 'disconnected') {
                this.round.interruptTransport();
                this.changes.publishLatest(undefined);
            }
        }, { emitCurrent: false }));
        this.subscriptions.add(startRepeating({
            timers: this.dependencies.timers,
            intervalMs: 16,
            firstRun: 'after-interval',
            run: () => this.advance()
        }));
    }

    onChange(listener: () => void): () => void {
        return this.changes.subscribeAndNotify(listener, undefined).unsubscribe;
    }

    getView(): TownMatchSession.View {
        return this.connection.getView();
    }

    appoint(): Promise<void> {
        return this.connection.appoint();
    }

    async act(action: TownMatchSession.Intent): Promise<void> {
        if (action.kind === 'start' || action.kind === 'extend') {
            if (this.clockWrite) {
                return;
            }
            const update = this.publishRoundClock(action);
            this.clockWrite = update;
            try {
                await update;
            }
            catch (error) {
                this.connection.report(error instanceof Error ? error.message : 'The room clock could not be updated.');
                return;
            }
            finally {
                this.clockWrite = undefined;
            }
        }
        await this.exchange.act(action);
    }

    /** Whether the page may reload now without dropping its player out of a round or its result (D1116 Q6, Q8). */
    isAtReloadSafePoint(): boolean {
        const checkpoint = this.round.checkpoints?.getState();
        const match = checkpoint?.committed?.state;
        const { isDirector } = this.connection.getView();
        return isTownMatchReloadSafePoint({
            settledLobby: checkpoint !== undefined && this.isSettledLobby(match, checkpoint, isDirector),
            isDirector,
            roundClockOpen: this.clockWrite !== undefined || (match !== undefined && this.isRoundClockOpen(match))
        });
    }

    setControls(controls: PracticeInput): void {
        this.round.controls = controls;
    }

    stop(): void {
        if (this.lifetime.signal.aborted) {
            return;
        }
        this.lifetime.abort();
        this.round.generation += 1;
        this.subscriptions.unsubscribe();
        this.room.stop();
        this.transport.stop();
        this.round.livePoses.clear();
        this.round.simulation?.stop();
    }

    private async publishRoundClock(
        action: Extract<TownMatchSession.Intent, { kind: 'start' | 'extend'; }> | { kind: 'finish'; }
    ): Promise<void> {
        const context = this.readRoundClockContext();
        if (!context) {
            return;
        }
        const { match, snapshot, timeline } = context;
        const base = { room: this.roomRef, matchId: match.matchId, directorEpoch: context.directorEpoch, timeline };
        const rooms = this.dependencies.browser.rooms;
        if (action.kind === 'start') {
            if (computeTownMatchStart(match) === match || !hasGuestParticipant(match, snapshot)) {
                return;
            }
            await writeGuestRoundClock(rooms, {
                ...base,
                action: {
                    kind: 'start',
                    players: match.participants.map((player) => player.id),
                    durationMs: 3000 + 1000 * match.remainingTicks / TOWN_MATCH_RATE
                }
            });
        }
        else if (action.kind === 'extend' && computeTownMatchExtension(match, action.expectedDurationTicks) !== match) {
            await writeGuestRoundClock(rooms, {
                ...base,
                action: {
                    kind: 'extend',
                    durationMs: 60000,
                    totalDurationMs: 3000 + 60000 + 1000 * action.expectedDurationTicks / TOWN_MATCH_RATE
                }
            });
        }
        else if (action.kind === 'finish' && timeline?.phase === match.matchId) {
            await writeGuestRoundClock(rooms, { ...base, action });
        }
    }

    /** The committed match and room clock a fresh director of this room may change; undefined otherwise. */
    private readRoundClockContext(): RoundClockContext | undefined {
        const { browser } = this.dependencies;
        const match = this.connection.getView().match;
        const snapshot = browser.rooms.current();
        const director = browser.director.status(this.roomRef);
        if (!match || !director.isDirector || !director.isFresh || !director.appointment || !snapshot) {
            return undefined;
        }
        const timeline = readRoomTimeline(snapshot.group.metadata, 'guest-play');
        return { match, snapshot, timeline, directorEpoch: director.appointment.epoch };
    }

    private async advance(): Promise<void> {
        try {
            this.connection.reconcileAuthority();
            await this.connection.recoverConnection();
            if (this.lifetime.signal.aborted) {
                return;
            }
            const checkpoints = this.round.checkpoints;
            if (!this.connection.getView().available || !checkpoints) {
                checkpoints?.interruptWait();
                this.pauseRound(this.dependencies.timers.nowMs());
                this.changes.publishLatest(undefined);
                return;
            }
            const now = this.dependencies.timers.nowMs();
            const view = this.connection.getView();
            if (view.recovering) {
                this.pauseRound(now);
            }
            else if (view.isDirector) {
                this.round.simulation?.advance(now, checkpoints.getState().committed?.state, this.dependencies.browser);
            }
            const match = checkpoints.getState().committed?.state;
            if (match?.phase === 'playing' && now - this.lastInput >= 50) {
                this.lastInput = now;
                await this.act({ kind: 'controls', ...this.round.controls });
                if (view.isDirector && !view.recovering) {
                    await this.exchange.publishLivePoses();
                }
            }
            const checkpoint = checkpoints.getState();
            await this.finishRoundClock(match, view.isDirector);
            await this.exchangeCheckpointsWhenDue(view, now, this.isSettledLobby(match, checkpoint, view.isDirector));
            this.changes.publishLatest(undefined);
        }
        catch (error) {
            this.connection.report(error instanceof Error ? error.message : 'The match connection failed.');
        }
    }

    private pauseRound(now: number): void {
        this.round.simulation?.pause(now);
        this.round.controls = { x: 0, z: 0, dash: this.round.controls.dash };
    }

    /** A director closes the guest round clock once its match has ended. */
    private async finishRoundClock(match: TownMatchState | undefined, isDirector: boolean): Promise<void> {
        const ended = match?.phase === 'finished' || match?.phase === 'interrupted';
        if (this.clockWrite || !isDirector || !ended || !this.isRoundClockOpen(match)) {
            return;
        }
        this.clockWrite = this.publishRoundClock({ kind: 'finish' });
        try {
            await this.clockWrite;
        }
        finally {
            this.clockWrite = undefined;
        }
    }

    /** The room's guest round clock still runs for this match. */
    private isRoundClockOpen(match: TownMatchState): boolean {
        const metadata = this.dependencies.browser.rooms.current()?.group.metadata ?? {};
        return readRoomTimeline(metadata, 'guest-play')?.phase === match.matchId;
    }

    private isSettledLobby(
        match: TownMatchState | undefined,
        checkpoint: TownMatchCheckpoints.State,
        isDirector: boolean
    ): boolean {
        return match?.phase === 'lobby' && !checkpoint.pending && !checkpoint.recoveryRequired &&
            !this.round.intent && !this.round.isReadyForgotten() &&
            (!isDirector || this.round.simulation?.getState() === match);
    }

    /**
     * A quiet lobby still retransmits for a peer that missed commitment. New rosters, commands and unsettled
     * checkpoints use the normal exchange interval.
     */
    private async exchangeCheckpointsWhenDue(
        view: TownMatchSession.View,
        now: number,
        settledLobby: boolean
    ): Promise<void> {
        if (now - this.lastExchange >= (settledLobby ? 1000 : 100)) {
            this.lastExchange = now;
            await this.exchange.exchangeCheckpoints(view.recovering);
        }
    }
}

interface RoundClockContext {
    readonly match: TownMatchState;
    readonly snapshot: GroupSnapshot;
    readonly timeline: RoomTimeline | null;
    readonly directorEpoch: number;
}

/** Only a match with a guest player runs on the room's guest round clock. */
function hasGuestParticipant(match: TownMatchState, snapshot: GroupSnapshot): boolean {
    return snapshot.members.some((member) =>
        member.guestLease && match.participants.some((player) => player.id === member.principalId)
    );
}
