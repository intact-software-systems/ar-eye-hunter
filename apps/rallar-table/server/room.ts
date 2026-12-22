import { WebSocket } from 'ws';

import type { ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { KeyedSerialRuns } from '../../../packages/shared/resilience/keyed-serial-runs.ts';

import type { createReferee } from './create-referee.ts';
import { verifyPlayer, type VerifiedPlayer } from './verify-player.ts';

export namespace Room {
    export interface Peer {
        readonly socket: WebSocket;
        readonly player: VerifiedPlayer;
        readonly credentials: ApiJsonValue;
    }
    export interface Config {
        readonly referee: NonNullable<ReturnType<typeof createReferee>>;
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
    private readonly updates = new KeyedSerialRuns<string>();
    private readonly ready = new Set<string>();

    constructor(config: Room.Config) {
        this.config = config;
    }

    connect(peer: Room.Peer) {
        const { socket, player } = peer;
        const actor = player.principalId;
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
                    return this.end();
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
        if (this.ready.has(actor) && !this.timers.has(actor)) {
            this.timers.set(actor, setTimeout(() => this.end(), 60000));
        }
        if (!this.peers.size && !this.timers.size) {
            return this.end();
        }
        this.refresh();
    }

    private sameTable(player: VerifiedPlayer) {
        const table = this.config.player;
        return table.groupId === player.groupId && table.owner === player.owner && table.gameId === player.gameId &&
            table.version === player.version && table.count === player.count;
    }

    private refresh(command?: Room.Command) {
        void this.updates.run(this.config.player.groupId, () => this.publish(command)).catch(() => this.end());
    }

    private async publish(command?: Room.Command) {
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
        if (peers.some((peer) => peer.socket.readyState !== WebSocket.OPEN)) {
            return;
        }
        this.admit(peers);
        const paused = this.timers.size > 0;
        const { referee } = this.config;
        if (command && peers.includes(command.sender) && !paused) {
            referee.accept(command.sender.player.principalId, command.action);
        }
        for (const { socket, player } of peers) {
            if (socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ ...referee.read(player.principalId), paused }));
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
            if (this.ready.has(actor)) {
                continue;
            }
            if (this.timers.size) {
                socket.close(4001);
            }
            else if (this.config.referee.join(actor)) {
                this.ready.add(actor);
            }
            else {
                socket.close(4003);
            }
        }
    }

    end() {
        this.config.remove();
        for (const timer of this.timers.values()) {
            clearTimeout(timer);
        }
        for (const peer of this.peers.values()) {
            peer.socket.close(4004);
        }
        this.peers.clear();
    }
}
