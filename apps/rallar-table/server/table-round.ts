import type { ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { KeyedSerialRuns } from '../../../packages/shared/resilience/keyed-serial-runs.ts';
import type { Timers } from '../../../packages/shared/resilience/timers.ts';
import { scheduleAtDeadline } from '../../../packages/shared/resilience/timing/schedule-at-deadline.ts';

import type { NightGame } from '../public-description.ts';
import { turnSeconds, type RoundView } from '../src/game-night/round.ts';
import type { Seat } from '../src/table-match.ts';
import { completedTurn, computeRoundAction } from './compute-round-action.ts';
import type { EveningScores } from './evening-scores.ts';
import { playComputerTurns } from './play-computer-turns.ts';
import {
    compareSeats,
    createRoundMatch,
    isRoundPaused,
    isTimedTurn,
    resolveSeat,
    toVisibleMatch,
    type RoundMatch
} from './round-match.ts';
import { socketOpen, type TableSocket } from './table-socket.ts';
import { verifyDestination } from './verify-destination.ts';
import { verifyRound, type RoundAccess } from './verify-round.ts';

export namespace TableRound {
    export interface Peer {
        readonly access: RoundAccess;
        readonly socket: TableSocket;
        readonly ticket: ApiJsonValue;
    }
    export interface Command {
        readonly sender: Peer;
        readonly action: ApiJsonValue;
    }
    export interface Config {
        readonly target: string;
        readonly game: NightGame;
        readonly timed: boolean;
        readonly scores: EveningScores | undefined;
        readonly interrupted: boolean;
        readonly capacity: number;
        readonly random: () => number;
        readonly occurrence: number;
        readonly newMatchId: () => string;
        readonly timers: Timers;
    }
}

export class TableRound {
    readonly config: TableRound.Config;
    private readonly peers = new Set<TableRound.Peer>();
    /** The last press of each connection until the round is not paused. */
    private waiting = new WeakMap<TableRound.Peer, ApiJsonValue>();
    private readonly updates = new KeyedSerialRuns<number>();
    private readonly lastView = new WeakMap<TableRound.Peer, string>();
    private roster: readonly RoundAccess[] = [];
    private connection = { ready: 0, paused: false };
    private play?: RoundMatch;
    private interrupted: boolean;
    private ended = false;
    private turnDeadline?: number;
    private cancelExpiry?: () => void;

    constructor(config: TableRound.Config) {
        this.config = config;
        this.interrupted = config.interrupted;
    }

    connect(peer: TableRound.Peer) {
        const { socket, access } = peer;
        for (const previous of this.peers) {
            if (
                previous.access.principalId === access.principalId &&
                (previous.access.seatClaim === null) === (access.seatClaim === null)
            ) {
                this.peers.delete(previous);
                previous.socket.close(4003);
            }
        }
        this.peers.add(peer);
        socket.once('close', () => {
            if (this.peers.delete(peer) && access.seatClaim !== null) {
                this.refresh();
            }
        });
        socket.on('message', (frame) => {
            try {
                this.refresh({ sender: peer, action: JSON.parse(frame.toString()) });
            }
            catch {
                socket.close(4002);
            }
        });
        this.refresh();
    }

    end() {
        this.ended = true;
        this.cancelExpiry?.();
        this.turnDeadline = undefined;
        for (const peer of this.peers) {
            peer.socket.close(4004);
        }
        this.peers.clear();
    }

    canResume() {
        return !!this.play && !this.ended;
    }

    publicView(): RoundView {
        return this.view(null);
    }

    private refresh(command?: TableRound.Command) {
        void this.updates.run(this.config.occurrence, () => this.publish(command)).catch(() => this.end());
    }

    private async publish(command?: TableRound.Command) {
        if (command) {
            this.waiting.set(command.sender, command.action);
        }
        const current = await this.readPeers();
        // Without a verified peer the court may have rotated. Keep the deadline for a same-round return.
        if (this.ended || current.length === 0) {
            this.connection = { ready: 0, paused: !!this.play && !this.play.match.result && !this.interrupted };
            return;
        }
        const players = current.filter((peer) => peer.access.seatClaim !== null);
        if (!this.play && !this.interrupted && players.length === this.config.capacity) {
            this.roster = players.map((peer) => peer.access).sort(compareSeats);
        }
        const connected = players.map((player) => resolveSeat(this.roster, player.access)).filter((seat) =>
            seat !== null
        );
        if (this.roster.length && this.config.capacity === 1) {
            connected.push(1);
        }
        this.advanceRound(connected, null);
        for (const player of players) {
            this.advanceRound(connected, resolveSeat(this.roster, player.access), this.waiting.get(player));
        }
        const ready = this.play ? connected.length : players.length;
        const paused = !this.interrupted && isRoundPaused(this.play, connected, this.config.timed);
        this.connection = { ready, paused };
        if (!paused) {
            this.waiting = new WeakMap();
        }
        this.broadcast(current, command?.sender);
    }

    private advanceRound(connected: readonly Seat[], seat: Seat | null, action?: ApiJsonValue) {
        if (!this.roster.length || this.interrupted || this.play?.match.result) {
            return;
        }
        const previous = this.play;
        const play = previous ?? createRoundMatch(this.config.game, this.config.newMatchId());
        const next = computeRoundAction(play, {
            seat,
            paused: isRoundPaused(play, connected, this.config.timed),
            action,
            turnDeadline: this.turnDeadline,
            now: this.config.timers.nowMs()
        });
        this.play = this.config.capacity === 1 ? playComputerTurns(next.play, this.config.random) : next.play;
        this.interrupted = next.interrupted;
        if (!previous || this.interrupted || this.play.match.result || completedTurn(previous, next.play)) {
            this.updateTurn(this.play);
        }
    }

    private view(seat: Seat | null): RoundView {
        return {
            seat,
            ...this.connection,
            turnDeadline: this.turnDeadline,
            interrupted: this.interrupted,
            ...toVisibleMatch(this.config.game, this.play, seat)
        };
    }

    private broadcast(current: readonly TableRound.Peer[], sender?: TableRound.Peer) {
        for (const peer of current) {
            const seat = resolveSeat(this.roster, peer.access);
            const message = JSON.stringify(this.view(seat));
            if (sender === peer || message !== this.lastView.get(peer)) {
                peer.socket.send(message);
                this.lastView.set(peer, message);
            }
        }
    }

    private updateTurn(play: RoundMatch) {
        const { match } = play;
        this.cancelExpiry?.();
        this.turnDeadline = undefined;
        if (match.result) {
            this.config.scores?.record(this.roster, match.result);
        }
        else if (this.config.timed && !this.interrupted && isTimedTurn(play)) {
            this.turnDeadline = this.config.timers.nowMs() + turnSeconds * 1000;
            this.scheduleExpiry(this.turnDeadline);
        }
    }

    private scheduleExpiry(deadline: number) {
        const { timers } = this.config;
        this.cancelExpiry = scheduleAtDeadline(timers, deadline, () => {
            if (deadline !== this.turnDeadline) {
                return;
            }
            if (timers.nowMs() < deadline) {
                this.scheduleExpiry(deadline);
                return;
            }
            this.refresh();
        });
    }

    private async readPeers() {
        const peers = Array.from(this.peers);
        const { target, timers } = this.config;
        const verified = await Promise.all(peers.map(({ access, ticket }) =>
            access.kind === 'destination'
                ? verifyDestination(target, ticket, () => timers.nowMs())
                : verifyRound(target, ticket)
        ));
        return peers.filter((peer, index) => {
            if (!this.peers.has(peer) || peer.socket.readyState !== socketOpen) {
                return false;
            }
            const access = verified[index];
            if (
                typeof access === 'number' || access.kind === 'lobby' || access.kind === 'standings' ||
                access.capacity !== this.config.capacity || !isCurrentSeat(peer.access, access, timers.nowMs()) ||
                this.play && access.seatClaim !== null && resolveSeat(this.roster, access) === null
            ) {
                this.peers.delete(peer);
                peer.socket.close(typeof access === 'number' ? access : 4001);
                return false;
            }
            return true;
        });
    }
}

function isCurrentSeat(previous: RoundAccess, current: RoundAccess, now: number) {
    if (
        current.groupId !== previous.groupId || current.lobbyId !== previous.lobbyId ||
        current.game !== previous.game || current.occurrence !== previous.occurrence ||
        current.closesAt !== previous.closesAt || current.closesAt <= now ||
        current.principalId !== previous.principalId || current.seatClaim !== previous.seatClaim
    ) {
        return false;
    }
    if (current.kind === 'destination') {
        return previous.kind === 'destination' && current.courtId === previous.courtId && now < current.validUntil;
    }
    return previous.kind === 'court';
}
