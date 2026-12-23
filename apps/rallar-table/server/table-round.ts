import { WebSocket } from 'ws';

import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { KeyedSerialRuns } from '../../../packages/shared/resilience/keyed-serial-runs.ts';

import { checkers, type Position } from '../src/checkers/checkers.ts';
import { isPath } from '../src/checkers/is-position.ts';
import type { RoundView } from '../src/game-night/round.ts';
import { createMatch, playTurn, type Match, type Seat } from '../src/table-match.ts';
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
        readonly occurrence: number;
        readonly newMatchId: () => string;
    }
}

export class TableRound {
    readonly config: TableRound.Config;
    private readonly peers = new Set<TableRound.Peer>();
    private readonly updates = new KeyedSerialRuns<number>();
    private readonly lastView = new WeakMap<TableRound.Peer, string>();
    private roster: readonly string[] = [];
    private match?: Match<Position>;
    private interrupted = false;

    constructor(config: TableRound.Config) {
        this.config = config;
    }

    connect(peer: TableRound.Peer) {
        const { socket, access, ticket } = peer;
        if (!this.match && access.offerRevision !== null && isApiJsonObject(ticket) && ticket.reconnect === true) {
            this.interrupted = true;
        }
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
        if (!this.match && !this.interrupted && players.length === 2) {
            this.roster = players.map((peer) => peer.access).sort(compareSeats).map((access) => access.principalId);
            this.match = createMatch(checkers, this.config.newMatchId());
        }
        const ready = players.length;
        if (command && players.includes(command.sender)) {
            this.accept(command, ready);
        }
        const paused = !!this.match && !this.match.result && !this.interrupted && ready < 2;
        for (const peer of current) {
            const seat = this.resolveSeat(peer);
            const view: RoundView = { seat, ready, paused, interrupted: this.interrupted, match: this.match };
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
                typeof access === 'number' || access.offerRevision !== peer.access.offerRevision ||
                access.closesAt <= Date.now() ||
                this.match && access.offerRevision !== null && !this.roster.includes(access.principalId)
            ) {
                this.peers.delete(peer);
                peer.socket.close(typeof access === 'number' ? access : 4001);
                return false;
            }
            return true;
        });
    }

    private resolveSeat(peer: TableRound.Peer): Seat | null {
        if (!this.match || peer.access.offerRevision === null) {
            return null;
        }
        return this.roster[1] === peer.access.principalId ? 1 : 0;
    }

    private accept({ sender, action }: TableRound.Command, ready: number) {
        const seat = this.resolveSeat(sender);
        const match = this.match;
        if (
            seat === null || !match || match.result || this.interrupted || !isApiJsonObject(action) ||
            action.id !== match.id || action.revision !== match.revision
        ) {
            return;
        }
        if (action.kind === 'interrupt') {
            this.interrupted = true;
        }
        if (ready === 2 && action.kind === 'turn' && isPath(action.action)) {
            this.match = playTurn(checkers, match, {
                id: action.id,
                revision: action.revision,
                seat,
                action: action.action
            });
        }
    }
}

function compareSeats(left: RoundAccess, right: RoundAccess) {
    return Number(left.offerRevision) - Number(right.offerRevision) ||
        (left.principalId < right.principalId ? -1 : 1);
}
