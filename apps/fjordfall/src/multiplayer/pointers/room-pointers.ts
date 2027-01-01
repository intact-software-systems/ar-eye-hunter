import type { Timers } from '@shared/resilience/timers.ts';

import { type SceneHit } from '../../drawing/extrusion.ts';
import type { RoomLink } from '../channels/room-link.ts';
import { maxGuests, type Cursor, type FaceMarker } from '../channels/room-protocol.ts';
import type { RoomIdentity } from '../connect-room.ts';
import type { HostPermissions } from '../host-permissions.ts';
import type { RoomDocument } from '../room-document.ts';
import type { RoomLeases } from '../workshop/room-leases.ts';
import type { WorkshopReviews } from '../workshop/workshop-reviews.ts';
import { displayMarkers, lifetime, pruneMarkers } from './pointer-markers.ts';
import { PointerRelay } from './pointer-relay.ts';
import { PointerVisibility } from './pointer-visibility.ts';
import { WaitingMarkers } from './waiting-markers.ts';

export interface ActivePointer {
    readonly colour: string;
    readonly cancelExpiry: () => void;
    readonly position: { object: string; cell: number; } | FaceMarker;
}

const colours = ['#5fffd6', '#ffad63', '#ec9aff', '#9ad5ff'];

export namespace RoomPointers {
    export interface Dependencies {
        readonly identity: RoomIdentity;
        readonly link: RoomLink;
        readonly access: HostPermissions;
        readonly leases: RoomLeases;
        readonly reviews: WorkshopReviews;
        readonly document: RoomDocument;
        readonly timers: Timers;
        now(): number;
        round(): number;
        available(): boolean;
    }
}

export class RoomPointers {
    private readonly room: RoomPointers.Dependencies;
    readonly host: boolean;
    readonly peers = new Map<string, ActivePointer>();
    private readonly listeners = new Set<() => void>();
    readonly visibility: PointerVisibility;
    private readonly relay: PointerRelay;
    private readonly markers: WaitingMarkers;

    private cancelRelay?: () => void;
    private pulseStamp = 0;
    private pulseTime = 0;
    private closed = false;

    constructor(room: RoomPointers.Dependencies) {
        this.room = room;
        this.visibility = new PointerVisibility(room);
        this.relay = new PointerRelay(room, this.visibility);
        this.markers = new WaitingMarkers(room, (cursor, recipient) => this.publish(cursor, recipient));
        this.host = room.identity.own === room.identity.director;
    }

    get own() {
        return this.room.identity.own;
    }
    point(object: string, cell: number) {
        if (!this.closed && this.room.available()) {
            this.markers.show({ kind: 'cursor', object, cell });
        }
    }

    pointFace(hit: SceneHit | false) {
        const { document, identity } = this.room;
        if (this.closed || !this.room.available() || !document.head) {
            return;
        }
        const cursor = {
            kind: 'cursor',
            hit,
            stamp: Math.floor(this.hostTime()),
            round: this.room.round(),
            revision: document.head.revision
        } as const;
        if (this.host) {
            this.receive(identity.own, cursor);
        }
        else {
            this.markers.show(cursor, identity.director);
        }
    }

    private publish(cursor: Cursor, recipient?: string) {
        void this.room.link.send(cursor, recipient).catch(() => {
            // A lost pointer expires at the receiver. Retrying could resurrect an old position.
        });
    }

    pulse(stamp: number, arrivedAt: number) {
        this.pulseStamp = stamp;
        this.pulseTime = arrivedAt;
    }

    receive(sender: string, cursor: Cursor) {
        if (this.closed || !this.room.available()) {
            return;
        }
        if ('cell' in cursor) {
            this.replace(sender, cursor.cell < 0 ? undefined : cursor, lifetime);
            return;
        }
        if (cursor.round !== this.room.round() || cursor.revision !== this.room.document.head?.revision) {
            return;
        }
        if ('markers' in cursor) {
            if (!this.host && sender === this.room.identity.director) {
                this.display(cursor.markers);
            }
            return;
        }
        const now = this.room.now();
        if (!this.host || cursor.stamp > now || now - cursor.stamp >= lifetime) {
            return;
        }
        if (!cursor.hit) {
            this.removeFace(sender);
        }
        else if (this.visibility.allowed(sender, cursor.hit)) {
            this.replace(sender, { artist: sender, hit: cursor.hit, stamp: Math.floor(now) }, lifetime);
        }
    }

    private display(markers: readonly FaceMarker[]) {
        displayMarkers(this, markers, this.hostTime());
    }

    /** A guest reckons on from the last heartbeat. That heartbeat was under way, so this runs behind the host. */
    private hostTime() {
        return this.host ? this.room.now() : this.pulseStamp + this.room.now() - this.pulseTime;
    }

    permissionsChanged() {
        this.visibility.reset();
        this.relay.permissionsChanged();
    }

    removeFace(sender: string) {
        const previous = this.peers.get(sender);
        if (previous && 'hit' in previous.position) {
            this.replace(sender, undefined, 0);
        }
    }

    replace(sender: string, position: ActivePointer['position'] | undefined, remaining: number) {
        const previous = this.peers.get(sender);
        if (!previous && (!position || this.peers.size >= maxGuests + 1)) {
            return;
        }
        previous?.cancelExpiry();
        if (!position) {
            this.peers.delete(sender);
        }
        else {
            const colour = previous?.colour ?? colours.find((value) =>
                !Array.from(this.peers.values()).some((peer) => peer.colour === value)
            ) ?? colours[0];
            const cancelExpiry = this.room.timers.schedule(() => this.replace(sender, undefined, 0), remaining);
            this.peers.set(sender, { position, colour, cancelExpiry });
        }
        if (this.host && (position && 'hit' in position || previous && 'hit' in previous.position)) {
            this.scheduleRelay();
        }
        if (sender !== this.room.identity.own) {
            this.redraw();
        }
    }

    prune() {
        if (this.closed) {
            return;
        }
        const activeFace = pruneMarkers(this);

        // A builder's first presence can arrive after the first relay.
        if (this.host && (activeFace || this.relay.pending)) {
            this.scheduleRelay();
        }
    }

    private scheduleRelay() {
        // Conflate the full set for each viewer, so one artist's motion never displaces another's.
        this.cancelRelay ??= this.room.timers.schedule(() => {
            // Recheck principals while removals can still join this relay.
            this.prune();
            this.cancelRelay = undefined;
            this.relay.relay(this.peers, (cursor, viewer) => this.markers.show(cursor, viewer));
        }, 80);
    }

    visible(object: string) {
        return Array.from(this.peers.values()).flatMap(({ position, colour }) =>
            'cell' in position && position.object === object ? [{ cell: position.cell, colour }] : []
        );
    }

    faces() {
        return Array.from(this.peers.values()).flatMap(({ position, colour }) =>
            'hit' in position && position.artist !== this.room.identity.own ? [{ ...position.hit, colour }] : []
        );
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

    clear() {
        this.cancelRelay?.();
        this.cancelRelay = undefined;
        this.markers.clear();
        this.relay.clear();
        for (const peer of this.peers.values()) {
            peer.cancelExpiry();
        }
        this.peers.clear();
        this.redraw();
    }

    close() {
        this.closed = true;
        this.clear();
        this.listeners.clear();
    }
}
