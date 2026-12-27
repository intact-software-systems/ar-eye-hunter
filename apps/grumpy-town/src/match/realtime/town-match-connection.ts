import type { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';

import type { TownMatchCheckpoints } from '../agreement/match-checkpoints.ts';
import { TownLobbyHold } from '../agreement/town-lobby-hold.ts';
import { permitsGuestFrame } from '../guest-round-clock.ts';
import type { TownMatchFrame } from '../match-protocol.ts';
import type { TownMatchRoom } from '../town-match-room.ts';
import type { TownMatchRound } from '../town-match-round.ts';
import type { TownMatchSession } from '../town-match-session.ts';
import type { TownMatchIdentity } from '../town-match.ts';
import type { TownMatchTransport } from './town-match-transport.ts';

export namespace TownMatchConnection {
    export interface Input {
        readonly dependencies: TownMatchSession.Dependencies;
        readonly room: TownMatchRoom;
        readonly round: TownMatchRound;
        readonly transport: TownMatchTransport;
        readonly signal: AbortSignal;
        readonly changes: SynchronousNotifications<void>;
    }
}

export class TownMatchConnection {
    error = '';
    private appointmentError = '';
    private recoveryError = '';
    private appointing = false;
    private readonly lobbyHold = new TownLobbyHold();
    private readonly dependencies: TownMatchSession.Dependencies;
    private readonly room: TownMatchRoom;
    private readonly round: TownMatchRound;
    private readonly transport: TownMatchTransport;
    private readonly signal: AbortSignal;
    private readonly changes: SynchronousNotifications<void>;

    constructor(input: TownMatchConnection.Input) {
        this.dependencies = input.dependencies;
        this.room = input.room;
        this.round = input.round;
        this.transport = input.transport;
        this.signal = input.signal;
        this.changes = input.changes;
    }

    getView(): TownMatchSession.View {
        const { director, members, appointmentEligibility } = this.room.getView();
        const session = this.dependencies.browser.session();
        const available = !this.signal.aborted && this.dependencies.browser.isConnected() &&
            director.isFresh &&
            members.some((member) => member.sessionId === session?.sessionId);
        const checkpoint = this.round.checkpoints?.getState();
        const match = checkpoint?.committed?.state;
        const authorityAligned = checkpoint?.authority.epoch === director.appointment?.epoch &&
            checkpoint?.authority.sessionId === director.appointment?.sessionId;
        const isAlone = members.length < 2;
        const holdsLobby = director.isDirector && match === undefined && this.lobbyHold.holds;
        const { interruption, recovering } = this.round.recovery.status({
            match,
            available,
            authorityAligned,
            recoveryRequired: checkpoint?.recoveryRequired === true,
            now: this.dependencies.timers.nowMs()
        });
        return {
            match,
            localId: session?.clientId,
            isDirector: director.isDirector,
            available,
            observing: Boolean(
                match && !match.seats.some((seat) => seat.id === session?.clientId && seat.status === 'active')
            ),
            waitingForLobbyPeers: director.isDirector && isWaitingForLobbyPeers(checkpoint, members),
            isStartPending: this.round.isStartPending(),
            presentIds: members.map((member) => member.id),
            recovering,
            interruption,
            inputGeneration: this.round.generation,
            error: this.error || this.recoveryError || (director.isFresh ? '' : this.appointmentError),
            appointmentEligibility: holdsLobby && isAlone
                ? { allowed: true, status: 'allowed' }
                : appointmentEligibility,
            appointing: this.appointing,
            holdsLobby,
            livePoses: available && !recovering
                ? this.round.livePoses.resolve(match, this.dependencies.timers.nowMs())
                : undefined,
            liveSend: this.transport.getLiveSend(),
            inputTransport: this.round.inputTransport
        };
    }

    /** The player asks to host. */
    appoint(): Promise<void> {
        this.lobbyHold.request();
        return this.claimHostRole();
    }

    private async claimHostRole(): Promise<void> {
        if (this.appointing || !this.room.getView().appointmentEligibility.allowed) {
            return;
        }
        this.appointing = true;
        this.appointmentError = '';
        this.changes.publishLatest(undefined);
        try {
            const appointed = await this.room.appoint();
            if (this.signal.aborted) {
                return;
            }
            if (appointed.left !== undefined) {
                this.appointmentError = appointed.left;
            }
            else {
                this.reconcileAuthority();
            }
        }
        catch (error) {
            if (!this.signal.aborted) {
                this.appointmentError = error instanceof Error ? error.message : 'Could not appoint the host.';
            }
        }
        finally {
            this.appointing = false;
            this.changes.publishLatest(undefined);
        }
    }

    async recoverConnection(): Promise<void> {
        const view = this.getView();
        const { director, members } = this.room.getView();
        const answeredByOthers = view.available && view.isDirector && !view.match && members.length > 1 &&
            this.round.checkpoints?.acknowledgedByAll === true;
        this.lobbyHold.observe(answeredByOthers, this.dependencies.timers.nowMs());
        if (!view.recovering) {
            this.round.recovery.resetWait();
            // The others wait for the first in line, also when its page was loaded again and has no match to recover.
            const mayHaveToHost = view.match !== undefined ||
                (director.appointment !== undefined && members.length > 1);
            if (view.available || !mayHaveToHost) {
                this.recoveryError = '';
                return;
            }
        }
        else {
            const now = this.dependencies.timers.nowMs();
            this.round.recovery.expire(view.match?.matchId, now);
            this.round.simulation?.pause(now);
        }
        try {
            const shouldAppoint = await this.room.refreshForRecovery();
            if (shouldAppoint) {
                await this.claimHostRole();
            }
        }
        catch (error) {
            // A failed refresh must not starve agreement over a still-authorized live channel.
            if (!this.signal.aborted && view.match) {
                this.recoveryError = error instanceof Error ? error.message : 'The room could not be refreshed.';
            }
        }
        this.reconcileAuthority();
        if (view.recovering) {
            this.round.interruptSimulation(this.getView());
        }
    }

    reconcileAuthority(): void {
        if (this.signal.aborted) {
            return;
        }
        const room = this.room.getView();
        this.room.reconcileGuestPeers(room);
        if (room.director.isFresh) {
            this.appointmentError = '';
        }
        this.round.reconcileAuthority(room);
    }

    permitsMatchFrame(senderId: string, frame: TownMatchFrame): boolean {
        const browser = this.dependencies.browser;
        const local = browser.session()?.sessionId;
        if (!local || !browser.isConnected()) {
            return false;
        }
        const { members } = this.room.getView();
        const sender = members.find((member) => member.sessionId === senderId);
        const receiver = members.find((member) => member.sessionId === local);
        const snapshot = browser.rooms.current();
        if (!sender || !receiver || !snapshot) {
            return false;
        }
        return permitsGuestFrame(snapshot, {
            sender: sender.id,
            receiver: receiver.id,
            frame,
            now: browser.deadlineAfter(0)
        });
    }

    isCurrent(generation: number): boolean {
        return !this.signal.aborted && generation === this.round.generation && this.getView().available;
    }

    report(message: string): void {
        if (!this.signal.aborted) {
            this.error = message;
            this.changes.publishLatest(undefined);
        }
    }
}

/** A lobby checkpoint the director proposed is still missing a present member. */
function isWaitingForLobbyPeers(
    checkpoint: TownMatchCheckpoints.State | undefined,
    members: readonly TownMatchIdentity[]
): boolean {
    const match = checkpoint?.committed?.state;
    return members.length > 1 && checkpoint?.pending?.checkpoint.state.phase === 'lobby' &&
        members.some((peer) => !match?.members.some((member) => member.sessionId === peer.sessionId));
}
