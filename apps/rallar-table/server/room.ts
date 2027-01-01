import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { KeyedSerialRuns } from '../../../packages/shared/resilience/keyed-serial-runs.ts';

import type { TableEnding } from '../src/party/table-ending.ts';
import type { GameNight } from './game-night.ts';
import { socketOpen, type TableSocket } from './table-socket.ts';
import { verifyPlayer, type VerifiedPlayer } from './verify-player.ts';

export namespace Room {
    export interface Peer {
        readonly socket: TableSocket;
        readonly player: VerifiedPlayer;
        readonly credentials: ApiJsonValue;
    }
    export interface Config {
        readonly night: GameNight;
        readonly target: string;
        readonly player: VerifiedPlayer;
        readonly remove: () => void;
    }
    export interface Command {
        readonly sender: Peer;
        readonly action: ApiJsonValue;
    }
}

export class Room {
    private readonly config: Room.Config;
    private readonly peers = new Map<string, Room.Peer>();
    private readonly timers = new Map<string, NodeJS.Timeout>();
    /** The last press of each connection until an update applies it. Another player can come or go meanwhile. */
    private waiting = new WeakMap<Room.Peer, ApiJsonValue>();
    private readonly updates = new KeyedSerialRuns<string>();

    constructor(config: Room.Config) {
        this.config = config;
    }

    connect(peer: Room.Peer) {
        const { socket, player } = peer;
        const actor = player.principalId;
        if (this.config.night.requiresServerClassics() && !supportsServerClassics(peer)) {
            if (!this.peers.size && !this.timers.size) {
                this.end();
            }
            return socket.close(4003);
        }
        if (!this.sameTable(player)) {
            return socket.close(4003);
        }
        this.peers.get(actor)?.socket.close(4003);
        this.peers.set(actor, peer);
        socket.once('close', () => this.disconnect(peer));
        socket.on('message', (frame) => {
            if (this.peers.get(actor) !== peer) {
                return;
            }
            try {
                const action: ApiJsonValue = JSON.parse(frame.toString());
                if (action === 'leave') {
                    return this.end('left');
                }
                this.refresh({ sender: peer, action });
            }
            catch {
                socket.close(4002);
            }
        });
        this.refresh();
    }

    private disconnect(peer: Room.Peer) {
        const actor = peer.player.principalId;
        if (this.peers.get(actor) !== peer) {
            return;
        }
        this.peers.delete(actor);
        if (this.config.night.hasSeat(actor) && !this.timers.has(actor)) {
            this.timers.set(actor, setTimeout(() => this.end('away'), 60000));
        }
        if (!this.peers.size && !this.timers.size) {
            return this.end();
        }
        this.refresh();
    }

    private sameTable(player: VerifiedPlayer) {
        const table = this.config.player;
        return table.groupId === player.groupId && table.owner === player.owner && table.gameId === player.gameId &&
            table.version === player.version && table.count === player.count && table.authority === player.authority;
    }

    private refresh(command?: Room.Command) {
        void this.updates.run(this.config.player.groupId, () => this.publish(command)).catch(() => this.end());
    }

    private async publish(command?: Room.Command) {
        if (command) {
            this.waiting.set(command.sender, command.action);
        }
        const peers = Array.from(this.peers.values());
        const verified = await Promise.all(peers.map((peer) => verifyPlayer(this.config.target, peer.credentials)));
        if (
            peers.length !== this.peers.size || peers.some((peer) => this.peers.get(peer.player.principalId) !== peer)
        ) {
            return;
        }
        for (const [index, peer] of peers.entries()) {
            const current = verified[index];
            if (!current || current.principalId !== peer.player.principalId || !this.sameTable(current)) {
                peer.socket.close(4001);
            }
        }
        if (peers.some((peer) => peer.socket.readyState !== socketOpen)) {
            return;
        }
        this.admit(peers);
        const paused = this.timers.size > 0;
        const { night } = this.config;
        const serverClassics = peers.length === this.config.player.count && peers.every(supportsServerClassics);
        if (!paused) {
            for (const peer of peers) {
                const action = this.waiting.get(peer);
                if (
                    action !== undefined &&
                    (serverClassics || !isApiJsonObject(action) || action.kind !== 'suggest-server')
                ) {
                    night.accept(peer.player.principalId, action);
                }
            }
            this.waiting = new WeakMap();
        }
        for (const { socket, player } of peers) {
            if (socket.readyState === socketOpen) {
                socket.send(JSON.stringify({ ...night.read(player.principalId), paused, serverClassics }));
            }
        }
    }

    private admit(peers: Room.Peer[]) {
        for (const { player } of peers) {
            clearTimeout(this.timers.get(player.principalId));
            this.timers.delete(player.principalId);
        }
        for (const { player, socket } of peers) {
            const actor = player.principalId;
            if (this.config.night.hasSeat(actor)) {
                continue;
            }
            if (this.timers.size) {
                socket.close(4001);
            }
            else if (!this.config.night.join(actor)) {
                socket.close(4003);
            }
        }
    }

    end(reason?: TableEnding) {
        this.config.remove();
        for (const timer of this.timers.values()) {
            clearTimeout(timer);
        }
        for (const peer of this.peers.values()) {
            peer.socket.close(4004, reason);
        }
        this.peers.clear();
    }
}

function supportsServerClassics({ credentials }: Room.Peer) {
    return isApiJsonObject(credentials) && credentials.serverClassics === true;
}
