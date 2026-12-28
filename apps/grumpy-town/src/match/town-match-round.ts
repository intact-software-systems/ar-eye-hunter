import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import type { PracticeInput } from '../practice-rules.ts';
import { TownMatchCheckpoints, type TownCheckpoint, type TownMatchAuthority } from './agreement/match-checkpoints.ts';
import { TownMatchRecoveryWindow } from './agreement/town-match-recovery-window.ts';
import type { TownMatchFrame } from './match-protocol.ts';
import type { TownMatchSeatObservation } from './match-seats.ts';
import {
    canOutliveConnection,
    isChoiceStillPossible,
    isReadyChoiceForgotten,
    resolvePendingChoice,
    resolveReadyChoiceInLobby,
    type PendingTownChoice,
    type TownReadyChoice
} from './pending-choice.ts';
import { TownMatchLivePoses } from './realtime/town-match-live-poses.ts';
import type { TownMatchRoom } from './town-match-room.ts';
import type { TownMatchSession } from './town-match-session.ts';
import { TownMatchSimulation } from './town-match-simulation.ts';
import {
    computeTownMatchRecovery,
    computeTownMatchRoster,
    createTownMatch,
    type TownMatchIdentity,
    type TownMatchState
} from './town-match.ts';

export namespace TownMatchRound {
    export interface Dependencies {
        readonly browser: Pick<RallarFacade, 'session'> & TownMatchSeatObservation['clock'];
        readonly timers: Pick<Timers, 'nowMs'>;
        readonly newMatchId: () => string;
    }
}

export class TownMatchRound {
    readonly livePoses = new TownMatchLivePoses();
    readonly recovery = new TownMatchRecoveryWindow();
    inputTransport: 'rtc' | 'ws' | 'none' = 'none';
    checkpoints: TownMatchCheckpoints | undefined;
    simulation: TownMatchSimulation | undefined;
    members: readonly TownMatchIdentity[] = [];
    controls: PracticeInput = { x: 0, z: 0, dash: 0 };
    generation = 0;
    private authorityKey = '';
    private readonly dependencies: TownMatchRound.Dependencies;
    private readonly room: Pick<TownMatchRoom, 'getView'>;
    private readonly signal: AbortSignal;
    intent: PendingTownChoice | undefined;
    /** The local player's last one, kept after it was confirmed. */
    readyChoice: TownReadyChoice | undefined;
    lastProposal: TownMatchFrame | undefined;
    committedProposal: TownMatchFrame | undefined;

    constructor(
        dependencies: TownMatchRound.Dependencies,
        room: Pick<TownMatchRoom, 'getView'>,
        signal: AbortSignal
    ) {
        this.dependencies = dependencies;
        this.room = room;
        this.signal = signal;
    }

    reconcileAuthority({ director, members, departedIds }: TownMatchRoom.View): void {
        if (this.signal.aborted) {
            return;
        }
        const localSessionId = this.dependencies.browser.session()?.sessionId;
        if (localSessionId && !members.some((member) => member.sessionId === localSessionId)) {
            // Presence expiry can fence our transport before the browser receives a socket-close event.
            this.checkpoints?.interruptTransport();
        }
        if (!director.appointment) {
            return;
        }
        const authority = {
            epoch: director.appointment.epoch,
            sessionId: director.appointment.sessionId,
            members
        };
        const key = JSON.stringify([
            authority.epoch,
            authority.sessionId,
            members.map((member) => [member.id, member.sessionId])
        ]);
        if (key === this.authorityKey || !director.isFresh || members.length === 0) {
            return;
        }
        const previous = this.checkpoints?.getState();
        const source = previous?.committed?.state;
        const active = source?.phase === 'playing' || source?.phase === 'countdown';
        const working = active
            ? computeTownMatchRecovery({ state: source, members, departedIds, clock: this.dependencies.browser })
                .right ?? source
            : source
            ? computeTownMatchRoster(source, members).right
            : createTownMatch(this.dependencies.newMatchId(), members).right;
        this.changeAuthority(authority, key, working);
    }

    private changeAuthority(authority: TownMatchAuthority, key: string, working: TownMatchState | undefined): void {
        const session = this.dependencies.browser.session();
        if (!session) {
            return;
        }
        const setting = { working, epoch: authority.epoch, sessionId: session.sessionId };
        if (this.intent && !isChoiceStillPossible(this.intent, setting)) {
            this.intent = undefined;
        }
        this.lastProposal = undefined;
        // A reloading peer has no in-memory state and needs the full agreed snapshot to rejoin.
        // Only the same appointed host can replay its original proposal in the same epoch.
        if (authority.sessionId !== session.sessionId || this.committedProposal?.epoch !== authority.epoch) {
            this.committedProposal = undefined;
        }
        this.members = authority.members;
        this.authorityKey = key;
        this.generation += 1;
        this.livePoses.clear();
        this.inputTransport = 'none';
        if (this.checkpoints) {
            this.checkpoints.changeAuthority(authority);
        }
        else {
            this.checkpoints = new TownMatchCheckpoints(authority, session.sessionId);
        }
        this.simulation?.stop();
        this.simulation = working ? new TownMatchSimulation(working, this.dependencies.timers.nowMs()) : undefined;
        this.resetControls(working);
    }

    /** Dashes are counted, so the count goes on from the one in this state. */
    private resetControls(state: TownMatchState | undefined): void {
        const localId = this.dependencies.browser.session()?.clientId;
        const dash = state?.players.find((player) => player.id === localId)?.consumedDash ?? 0;
        this.controls = { x: 0, z: 0, dash };
    }

    /** The host's own lobby takes a start at once or not at all; sent again, a refused one would be ignored. */
    dropRefusedStart(frame: TownMatchFrame): void {
        if (this.intent?.frame === frame && frame.action.kind === 'start' && !this.isStartPending()) {
            this.intent = undefined;
        }
    }

    isStartPending(): boolean {
        const phase = this.simulation?.getState().phase;
        return phase !== undefined && phase !== 'lobby' &&
            this.checkpoints?.getState().committed?.state.phase === 'lobby';
    }

    interruptTransport(): void {
        this.generation += 1;
        this.livePoses.clear();
        this.inputTransport = 'none';
        const authority = this.checkpoints?.getState().authority;
        this.checkpoints?.interruptTransport();
        if (authority?.sessionId !== this.dependencies.browser.session()?.sessionId) {
            this.lastProposal = undefined;
            this.committedProposal = undefined;
        }
        if (this.intent && !canOutliveConnection(this.intent)) {
            this.intent = undefined;
        }
        this.simulation?.pause(this.dependencies.timers.nowMs());
        this.controls = { x: 0, z: 0, dash: this.controls.dash };
    }

    interruptSimulation(view: TownMatchSession.View): void {
        if (this.signal.aborted || !view.interruption || !view.isDirector || !view.match) {
            return;
        }
        const source = this.checkpoints?.getState().recoveryCheckpoint?.state ?? view.match;
        if (source.matchId !== view.match.matchId) {
            return;
        }
        const state = computeTownMatchRoster(source, this.members).right;
        const working = this.simulation?.getState();
        const phase = source.phase === 'finished' ? 'finished' : 'interrupted';
        if (
            state &&
            (working?.phase !== phase || working.tick !== state.tick ||
                working.countdownTicks !== state.countdownTicks)
        ) {
            this.simulation?.stop();
            this.simulation = new TownMatchSimulation({
                ...state,
                phase,
                interruption: source.phase === 'finished' ? undefined : view.interruption
            }, this.dependencies.timers.nowMs());
        }
    }

    restoreRecovery(recovery: TownMatchCheckpoints.State, view: TownMatchSession.View): boolean {
        const source = recovery.recoveryCheckpoint?.state;
        if (
            !recovery.recoveryRequired || !recovery.recovered || !source ||
            (view.interruption && source.matchId === view.match?.matchId)
        ) {
            return true;
        }
        const working = this.computeWorkingState(source);
        if (!working) {
            return false;
        }
        this.startSimulation(working);
        return true;
    }

    /** As host, goes on from a later confirmed state that a player shows. */
    adoptShownState(checkpoint: TownCheckpoint, senderId: string): boolean {
        // The clock cannot always tell yet whether a seat has expired; the player shows the state again.
        const working = this.computeWorkingState(checkpoint.state);
        if (!working || !this.checkpoints?.adoptShownState(checkpoint, senderId)) {
            return false;
        }
        this.recovery.restart(checkpoint, this.dependencies.timers.nowMs());
        this.lastProposal = undefined;
        this.committedProposal = undefined;
        this.goOnFrom(working);
        this.startSimulation(working);
        return true;
    }

    /** The host's moment can be earlier than this player's: what was shown and pressed since does not count any more. */
    followBack(before: TownMatchState | undefined): void {
        const now = this.checkpoints?.getState().committed?.state;
        if (before && now && now.matchId === before.matchId && now.tick < before.tick) {
            this.goOnFrom(now);
        }
    }

    private goOnFrom(state: TownMatchState): void {
        this.generation += 1;
        this.livePoses.clear();
        this.resetControls(state);
    }

    private computeWorkingState(source: TownMatchState): TownMatchState | undefined {
        return source.phase === 'playing' || source.phase === 'countdown'
            ? computeTownMatchRecovery({
                state: source,
                members: this.members,
                departedIds: this.room.getView().departedIds,
                clock: this.dependencies.browser
            }).right
            : computeTownMatchRoster(source, this.members).right;
    }

    private startSimulation(working: TownMatchState): void {
        this.simulation?.stop();
        this.simulation = new TownMatchSimulation(working, this.dependencies.timers.nowMs());
    }

    confirmReplayedFrames(committed: TownCheckpoint | undefined, localId: string | undefined): void {
        if (!committed) {
            return;
        }
        if (this.lastProposal?.sequence === committed.sequence) {
            this.committedProposal = this.lastProposal;
            this.lastProposal = undefined;
        }
        this.intent = resolvePendingChoice(this.intent, committed.state, localId);
        this.readyChoice = resolveReadyChoiceInLobby(this.readyChoice, committed.state, localId);
    }

    isReadyForgotten(): boolean {
        const committed = this.checkpoints?.getState().committed?.state;
        return this.intent === undefined &&
            isReadyChoiceForgotten(this.readyChoice, committed, this.dependencies.browser.session()?.clientId);
    }
}
