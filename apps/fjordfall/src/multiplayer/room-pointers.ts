import { createDefaultTimers } from '@shared/resilience/timers.ts';

import type { RoomLink } from './room-link.ts';
import type { Signal } from './room-protocol.ts';

interface PeerPointer {
    readonly object: string;
    readonly cell: number;
    readonly colour: string;
}
interface ActivePointer extends PeerPointer {
    readonly cancelExpiry: () => void;
}

const colours = ['#5fffd6', '#ffad63', '#ec9aff', '#9ad5ff'];

export class RoomPointers {
    private readonly link: RoomLink;
    private readonly timers = createDefaultTimers();
    private readonly peers = new Map<string, ActivePointer>();
    private readonly listeners = new Set<() => void>();
    private closed = false;

    constructor(link: RoomLink) {
        this.link = link;
    }

    point(object: string, cell: number) {
        if (!this.closed) {
            // RoomLink already paces the cursor stream and retains only its newest value.
            void this.link.send({ kind: 'cursor', object, cell }).catch(() => {
                // A lost pointer expires at the receiver. Retrying could resurrect an old position.
            });
        }
    }

    receive(sender: string, data: Extract<Signal, { kind: 'cursor'; }>) {
        if (this.closed) {
            return;
        }
        const previous = this.peers.get(sender);
        previous?.cancelExpiry();
        if (data.cell < 0) {
            this.peers.delete(sender);
        }
        else {
            const colour = previous?.colour ?? colours.find((value) =>
                !Array.from(this.peers.values()).some((peer) => peer.colour === value)
            ) ?? colours[0];
            const cancelExpiry = this.timers.schedule(() => {
                this.peers.delete(sender);
                this.redraw();
            }, 1800);
            this.peers.set(sender, { object: data.object, cell: data.cell, colour, cancelExpiry });
        }
        this.redraw();
    }

    visible(object: string): readonly PeerPointer[] {
        return Array.from(this.peers.values()).filter((peer) => peer.object === object);
    }

    subscribe(redraw: () => void) {
        this.listeners.add(redraw);
        return () => this.listeners.delete(redraw);
    }

    private redraw() {
        for (const listener of this.listeners) {
            listener();
        }
    }

    close() {
        this.closed = true;
        for (const peer of this.peers.values()) {
            peer.cancelExpiry();
        }
        this.peers.clear();
        this.redraw();
        this.listeners.clear();
    }
}
