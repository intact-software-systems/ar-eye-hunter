import type { Timers } from '@shared/resilience/timers.ts';

import { adjacentCell, AREA, type SceneHit } from '../drawing/extrusion.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { RoomIdentity } from './connect-room.ts';
import type { HostPermissions } from './host-permissions.ts';
import type { RoomDocument } from './room-document.ts';
import type { RoomLeases } from './room-leases.ts';
import type { RoomLink } from './room-link.ts';
import { maxGuests, type FaceMarker, type Signal } from './room-protocol.ts';
import type { WorkshopReviews } from './workshop-reviews.ts';

interface ActivePointer {
    readonly colour: string;
    readonly cancelExpiry: () => void;
    readonly position: { object: string; cell: number; } | FaceMarker;
}

const colours = ['#5fffd6', '#ffad63', '#ec9aff', '#9ad5ff'];
const lifetime = 1800;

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
    private readonly host: boolean;
    private readonly peers = new Map<string, ActivePointer>();
    private readonly listeners = new Set<() => void>();
    private readonly parts = new WeakMap<WorldObject, Map<number, { hidden: boolean; locked: boolean; }>>();
    private permissions = new WeakMap<WorldObject, Map<string, boolean>>();
    private readonly recipients = new Set<string>();
    private cancelRelay?: () => void;
    private pulseStamp = 0;
    private pulseTime = 0;
    private closed = false;

    constructor(room: RoomPointers.Dependencies) {
        this.room = room;
        this.host = room.identity.own === room.identity.director;
    }

    point(object: string, cell: number) {
        if (!this.closed && this.room.available()) {
            this.publish({ kind: 'cursor', object, cell });
        }
    }

    pointFace(hit: SceneHit | false) {
        const { document, identity } = this.room;
        if (this.closed || !this.room.available() || !document.head) {
            return;
        }
        const stamp = this.host ? Math.floor(this.room.now()) : this.pulseStamp;
        const cursor = {
            kind: 'cursor',
            hit,
            stamp,
            round: this.room.round(),
            revision: document.head.revision
        } as const;
        if (this.host) {
            this.receive(identity.own, cursor);
        }
        else {
            this.publish(cursor, identity.director);
        }
    }

    private publish(cursor: Extract<Signal, { kind: 'cursor'; }>, recipient?: string) {
        void this.room.link.send(cursor, recipient).catch(() => {
            // A lost pointer expires at the receiver. Retrying could resurrect an old position.
        });
    }

    pulse(stamp: number) {
        this.pulseStamp = stamp;
        this.pulseTime = this.room.now();
    }

    receive(sender: string, cursor: Extract<Signal, { kind: 'cursor'; }>) {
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
        else if (this.allowed(sender, cursor.hit)) {
            this.replace(sender, { artist: sender, hit: cursor.hit, stamp: Math.floor(now) }, lifetime);
        }
    }

    private display(markers: readonly FaceMarker[]) {
        const now = this.pulseStamp + this.room.now() - this.pulseTime;
        const current = new Set<string>();
        for (const marker of markers) {
            const remaining = Math.min(lifetime, marker.stamp + lifetime - now);
            if (remaining <= 0 || marker.artist === this.room.identity.own || !this.exposed(marker.hit)) {
                continue;
            }
            current.add(marker.artist);
            this.replace(marker.artist, marker, remaining);
        }
        for (const sender of this.peers.keys()) {
            if (!current.has(sender)) {
                this.removeFace(sender);
            }
        }
    }

    private allowed(sender: string, hit: SceneHit) {
        const { access, identity, reviews, leases } = this.room;
        const item = this.exposed(hit);
        if (
            !item || !access.canEdit(sender) || (sender !== identity.director && reviews.required) ||
            leases.list.some((lease) => lease.object === hit.id || lease.owner === sender)
        ) {
            return false;
        }
        // A restricted area check measures the entire drawing. Reuse it for this immutable creation.
        let grants = this.permissions.get(item);
        if (!grants) {
            grants = new Map();
            this.permissions.set(item, grants);
        }
        if (!grants.has(sender)) {
            grants.set(sender, access.canEditObject(sender, item));
        }
        return grants.get(sender);
    }

    permissionsChanged() {
        this.permissions = new WeakMap();
        for (const viewer of this.recipients) {
            if (!this.room.access.members.has(viewer)) {
                this.recipients.delete(viewer);
            }
        }
    }

    private exposed(hit: SceneHit) {
        const item = this.room.document.head?.world.objects.find((object) => object.id === hit.id);
        if (!item || !occupied(item, hit.block)) {
            return;
        }
        let parts = this.parts.get(item);
        if (!parts) {
            parts = new Map();
            for (const part of item.parts ?? []) {
                for (const block of part.blocks) {
                    parts.set(block, part);
                }
            }
            this.parts.set(item, parts);
        }
        const part = parts.get(hit.block);
        const adjacent = adjacentCell(hit.block, hit.face);
        if (!part?.hidden && !part?.locked && (!occupied(item, adjacent) || parts.get(adjacent)?.hidden)) {
            return item;
        }
    }

    private removeFace(sender: string) {
        const previous = this.peers.get(sender);
        if (previous && 'hit' in previous.position) {
            this.replace(sender, undefined, 0);
        }
    }

    private replace(sender: string, position: ActivePointer['position'] | undefined, remaining: number) {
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
        let activeFace = false;
        for (const [sender, { position }] of this.peers) {
            if (!('hit' in position)) {
                continue;
            }
            if (this.host ? this.allowed(sender, position.hit) : this.exposed(position.hit)) {
                activeFace = true;
            }
            else {
                this.removeFace(sender);
            }
        }
        // A builder's first presence can arrive after the first relay.
        if (this.host && (activeFace || this.recipients.size)) {
            this.scheduleRelay();
        }
    }

    private scheduleRelay() {
        // Conflate the full set for each viewer, so one artist's motion never displaces another's.
        this.cancelRelay ??= this.room.timers.schedule(() => {
            // Recheck principals while removals can still join this relay.
            this.prune();
            this.cancelRelay = undefined;
            this.relay();
        }, 80);
    }

    private relay() {
        const { access, document, identity } = this.room;
        if (!this.room.available() || !document.head) {
            return;
        }
        for (const viewer of access.members.keys()) {
            if (viewer === identity.own) {
                continue;
            }
            const markers: FaceMarker[] = [];
            for (const { position } of this.peers.values()) {
                if ('hit' in position && position.artist !== viewer && this.allowed(viewer, position.hit)) {
                    markers.push(position);
                }
            }
            if (!markers.length && !this.recipients.delete(viewer)) {
                continue;
            }
            if (markers.length) {
                this.recipients.add(viewer);
            }
            this.publish(
                { kind: 'cursor', round: this.room.round(), revision: document.head.revision, markers },
                viewer
            );
        }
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
        this.recipients.clear();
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

function occupied({ sketch }: WorldObject, block: number) {
    return block >= 0 && block < sketch.depth * AREA && !!(sketch.overrides[block] ?? sketch.grid[block % AREA]);
}
