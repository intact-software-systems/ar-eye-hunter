import { WebSocket } from 'ws';

import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { KeyedSerialRuns } from '../../../packages/shared/resilience/keyed-serial-runs.ts';
import type { Timers } from '../../../packages/shared/resilience/timers.ts';

import { battleship } from '../src/battleship/battleship.ts';
import type { NightGame, RoundView } from '../src/game-night/round.ts';
import type { Seat } from '../src/table-match.ts';
import type { EveningScores } from './evening-scores.ts';
import { playComputerTurns } from './play-computer-turns.ts';
import {
    computeRoundTurn,
    createRoundMatch,
    type RoundMatch
} from './round-match.ts';
import { verifyRound, type RoundAccess } from './verify-round.ts';

export namespace TableRound {
    export interface Peer {
        readonly access: RoundAccess;
        readonly socket: WebSocket;
        readonly ticket: ApiJsonValue;
    }
    export interface Command {
        readonly sender: Peer;
        readonly action: ApiJsonValue;
    }
    export interface Config {
        readonly target: string;
        readonly game: NightGame;
        readonly scores: EveningScores;
        readonly interrupted: boolean;
        readonly capacity: number;
        readonly random: () => number;
        readonly occurrence: number;
        readonly newMatchId: () => string;
        readonly timers: Pick<Timers, 'nowMs'>;
    }
}

export class TableRound {
    readonly config: TableRound.Config;
    private readonly peers = new Set<TableRound.Peer>();
    private readonly updates = new KeyedSerialRuns<number>();
    private readonly lastView = new WeakMap<TableRound.Peer, string>();
    private roster: readonly RoundAccess[] = [];
    private play?: RoundMatch;
    private interrupted: boolean;

    constructor(config: TableRound.Config) {
        this.config = config;
        this.interrupted = config.interrupted;
    }

    connect(peer: TableRound.Peer) {
        const { socket, access } = peer;
        for (const previous of this.peers) {
            if (
                previous.access.principalId === access.principalId &&
                (previous.access.offerRevision === null) === (access.offerRevision === null)
            ) {
                this.peers.delete(previous);
                previous.socket.close(4003);
            }
        }
        this.peers.add(peer);
        socket.once('close', () => {
            if (this.peers.delete(peer) && access.offerRevision !== null) {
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
        for (const peer of this.peers) {
            peer.socket.close(4004);
        }
        this.peers.clear();
    }

    private refresh(command?: TableRound.Command) {
        void this.updates.run(this.config.occurrence, () => this.publish(command)).catch(() => this.end());
    }

    private async publish(command?: TableRound.Command) {
        const current = await this.readPeers();
        const players = current.filter((peer) => peer.access.offerRevision !== null);
        if (!this.play && !this.interrupted && players.length === this.config.capacity) {
            this.roster = players.map((peer) => peer.access).sort(compareSeats);
            this.play = createRoundMatch(this.config.game, this.config.newMatchId());
        }
        const ready = players.length + Number(this.config.capacity === 1 && !!this.play);
        if (command && players.includes(command.sender)) {
            this.accept(command, ready);
        }
        const paused = !!this.play && !this.play.match.result && !this.interrupted && ready < 2;
        for (const peer of current) {
            const seat = this.resolveSeat(peer.access);
            const view: RoundView = { seat, ready, paused, interrupted: this.interrupted, ...this.project(seat) };
            const message = JSON.stringify(view);
            if (command?.sender === peer || message !== this.lastView.get(peer)) {
                peer.socket.send(message);
                this.lastView.set(peer, message);
            }
        }
    }

    private async readPeers() {
        const peers = Array.from(this.peers);
        const verified = await Promise.all(peers.map((peer) => verifyRound(this.config.target, peer.ticket)));
        return peers.filter((peer, index) => {
            if (!this.peers.has(peer) || peer.socket.readyState !== WebSocket.OPEN) {
                return false;
            }
            const access = verified[index];
            if (
                typeof access === 'number' || access.kind !== 'court' ||
                access.capacity !== this.config.capacity ||
                access.offerRevision !== peer.access.offerRevision ||
                access.closesAt <= this.config.timers.nowMs() ||
                this.play && access.offerRevision !== null && this.resolveSeat(access) === null
            ) {
                this.peers.delete(peer);
                peer.socket.close(typeof access === 'number' ? access : 4001);
                return false;
            }
            return true;
        });
    }

    private resolveSeat(access: RoundAccess): Seat | null {
        const seat = this.roster.findIndex((player) =>
            player.principalId === access.principalId && player.offerRevision === access.offerRevision
        );
        return seat === 0 || seat === 1 ? seat : null;
    }

    private project(seat: Seat | null) {
        if (!this.play) {
            return { game: this.config.game };
        }
        if (this.play.game !== 'battleship') {
            return this.play;
        }
        const { game, match } = this.play;
        const { id, history, revision, result } = match;
        const view = battleship.view(match.position, seat ?? 0);
        const { side, settingUp, shots, incoming } = view;
        const position = seat === null ? { side, settingUp, shots, incoming, result } : view;
        return { game, match: { id, history, revision, result, position } };
    }

    private accept({ sender, action }: TableRound.Command, ready: number) {
        const seat = this.resolveSeat(sender.access);
        const play = this.play;
        if (seat === null || !play || play.match.result || this.interrupted || !isApiJsonObject(action)) {
            return;
        }
        const { id, revision, kind } = action;
        if (kind === 'interrupt') {
            this.interrupted = id === play.match.id && revision === play.match.revision;
            return;
        }
        if (ready !== 2 || kind !== 'turn' || typeof id !== 'string' || typeof revision !== 'number') {
            return;
        }
        this.play = computeRoundTurn(play, { id, revision, seat, action: action.action });
        if (this.config.capacity === 1) {
            this.play = playComputerTurns(this.play, this.config.random);
        }
        if (this.play.match.result) {
            this.config.scores.record(this.roster, this.play.match.result);
        }
    }
}

function compareSeats(left: RoundAccess, right: RoundAccess) {
    return Number(left.offerRevision) - Number(right.offerRevision) ||
        (left.principalId < right.principalId ? -1 : 1);
}
