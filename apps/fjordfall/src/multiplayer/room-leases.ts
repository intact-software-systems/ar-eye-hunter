import { jsonEquals } from '@shared/repository/state-utils.ts';
import { AREA, computeVolume, GRID_SIZE } from '../drawing/extrusion.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import type { RoomIdentity } from './connect-room.ts';
import type { HostPermissions } from './host-permissions.ts';
import type { Proposal, RoomDocument } from './room-document.ts';
import type { Command, LeaseGrant, LeasePreview, Signal } from './room-protocol.ts';

interface Session {
    identity: RoomIdentity;
    access: HostPermissions;
    document: RoomDocument;
    round(): number;
    available(): boolean;
    command(request: Extract<Command, { kind: 'lease'; }>): Promise<void>;
    live(data: Extract<Signal, { kind: 'lease-live'; }>): void;
    changed(): void;
}
interface Active {
    grant: LeaseGrant;
    until: number;
    preview?: LeasePreview;
}
interface Attempt {
    request: Extract<Command, { kind: 'lease'; }>;
    result: PromiseWithResolvers<boolean>;
    until: number;
}

function thumbnail(item: WorldObject): LeasePreview {
    const { sketch } = item;
    const { cells } = computeVolume(sketch);
    const pixels = Array<string>(256).fill('000000');
    for (let i = 0; i < cells.length; i++) {
        const ink = cells[i];
        if (ink) {
            const x = i % GRID_SIZE, y = Math.floor(i % AREA / GRID_SIZE);
            pixels[Math.floor(y / 4) * 16 + Math.floor(x / 4)] = sketch.palette[ink - 1].colour.slice(1);
        }
    }
    return { name: item.name, depth: sketch.depth, pixels: pixels.join('') };
}

const duration = 4000;

export class RoomLeases {
    private readonly session: Session;
    private readonly host: boolean;
    private readonly own: string;
    private readonly active = new Map<string, Active>();
    private readonly serial = new Map<string, number>();
    private readonly queued = new Map<string, Extract<Command, { kind: 'lease'; }>>();
    private attempt?: Attempt;
    private seq = 0;
    private stamp = 0;
    constructor(session: Session) {
        this.session = session;
        this.own = session.identity.own;
        this.host = this.own === session.identity.director;
    }
    get list() {
        return [...this.active.values()].map(({ grant, preview }) => ({
            object: grant.object,
            owner: grant.owner,
            mine: grant.owner === this.own,
            preview
        }));
    }
    snapshot() {
        return [...this.active.values()].map(({ grant }) => grant);
    }
    token(object: string) {
        const active = this.active.get(object);
        if (active && active.grant.owner === this.own && this.valid(active)) {
            return active.grant.token;
        }
    }
    private canEdit(owner: string, object: string) {
        const item = this.session.document.head?.world.objects.find((item) => item.id === object);
        return !!item && this.session.access.canEditObject(owner, item);
    }
    private valid(entry: Active) {
        const { grant, until } = entry;
        return this.session.available() &&
            (!this.host || this.canEdit(grant.owner, grant.object) &&
                    (grant.owner === this.own || performance.now() < until));
    }
    async acquire(item: WorldObject) {
        const head = this.session.document.head;
        if (!head || !this.session.available() || !jsonEquals(head.world.objects.find((o) => o.id === item.id), item)) {
            return false;
        }
        if (this.token(item.id)) {
            return true;
        }
        if (this.attempt || this.active.has(item.id)) {
            return false;
        }
        const request = {
            kind: 'lease',
            operation: 'claim',
            id: crypto.randomUUID(),
            base: head.revision,
            object: item.id,
            seq: ++this.seq,
            stamp: this.host ? Math.floor(performance.now()) : this.stamp,
            round: this.session.round()
        } as const;
        const result = Promise.withResolvers<boolean>();
        this.attempt = { request, result, until: performance.now() + duration };
        void this.session.command(request).catch(() => this.refuse(request.id));
        return result.promise;
    }
    refuse(id: string) {
        if (this.attempt?.request.id === id && !this.token(this.attempt.request.object)) {
            this.attempt.result.resolve(false);
            this.attempt = undefined;
            this.session.changed();
        }
    }
    release() {
        if (!this.attempt) {
            return;
        }
        const { request, result } = this.attempt;
        this.attempt = undefined;
        result.resolve(false);
        if (this.active.get(request.object)?.grant.owner === this.own) {
            this.active.delete(request.object);
        }
        void this.session.command({ ...request, operation: 'release', seq: ++this.seq }).catch(
            () => {/* Host expiry releases a disconnected editor. */}
        );
        this.session.changed();
    }
    preview(item: WorldObject) {
        const entry = this.active.get(item.id);
        if (entry && this.token(item.id)) {
            entry.preview = thumbnail(item);
        }
    }
    private remove(entry: Active) {
        this.active.delete(entry.grant.object);
        if (entry.grant.owner === this.own) {
            this.attempt?.result.resolve(false);
            this.attempt = undefined;
        }
        this.session.changed();
    }
    clear() {
        this.attempt?.result.resolve(false);
        this.attempt = undefined;
        this.active.clear();
        this.serial.clear();
        this.queued.clear();
    }
    depart(sender: string) {
        this.serial.set(sender, Number.MAX_SAFE_INTEGER);
        this.queued.delete(sender);
        for (const entry of this.active.values()) {
            if (entry.grant.owner === sender) {
                this.remove(entry);
            }
        }
    }
    prune() {
        for (const [owner, request] of this.queued) {
            if (!this.canEdit(owner, request.object)) {
                this.queued.delete(owner);
            }
        }
        for (const entry of this.active.values()) {
            if (!this.valid(entry)) {
                this.remove(entry);
            }
        }
    }
    async command(owner: string, request: Extract<Command, { kind: 'lease'; }>) {
        const { object, seq, base, id, round, stamp } = request;
        if (!this.host || round !== this.session.round() || seq <= (this.serial.get(owner) ?? 0)) {
            return false;
        }
        this.serial.set(owner, seq);
        this.queued.delete(owner);
        if (request.operation === 'release') {
            const entry = this.active.get(object);
            if (entry?.grant.owner === owner && entry.grant.request === id) {
                this.remove(entry);
            }
            return true;
        }
        if (!this.session.available() || !this.canEdit(owner, object)) {
            return false;
        }
        this.queued.set(owner, request);
        let granted = false;
        // A new lease must see the accepted head even when a publication is already in flight.
        await this.session.document.onTurn(() => {
            this.prune();
            // Losing permission cancels this request even if access returns before its turn.
            if (this.queued.get(owner) !== request) {
                return;
            }
            this.queued.delete(owner);
            const now = performance.now();
            if (
                !this.session.available() || round !== this.session.round() ||
                stamp > now || now - stamp > duration || this.active.has(object) ||
                this.snapshot().some((entry) => entry.owner === owner) ||
                !this.session.document.unchangedSince(object, base)
            ) {
                return;
            }
            const grant = { owner, object, base, request: id, token: crypto.randomUUID() };
            this.active.set(object, { grant, until: now + duration });
            granted = true;
            if (owner === this.own) {
                this.attempt?.result.resolve(true);
            }
            this.session.changed();
        });
        return granted;
    }
    allows(owner: string, world: FjordWorld, proposal: Proposal) {
        this.prune();
        const current = this.session.document.head!.world;
        let matched = proposal.lease === undefined;
        for (const { grant } of this.active.values()) {
            if (grant.owner === owner && grant.token === proposal.lease && proposal.base >= grant.base) {
                matched = true;
                continue;
            }
            const source = current.objects.find((item) => item.id === grant.object);
            if (!jsonEquals(source, world.objects.find((item) => item.id === grant.object))) {
                return false;
            }
        }
        return matched;
    }
    accepted(owner: string, token: string) {
        for (const entry of this.active.values()) {
            if (entry.grant.owner === owner && entry.grant.token === token) {
                this.remove(entry);
            }
        }
    }
    pulse(stamp: number, grants: readonly LeaseGrant[]) {
        if (this.host || stamp < this.stamp) {
            return;
        }
        this.stamp = stamp;
        for (const entry of this.active.values()) {
            if (!grants.some((grant) => grant.token === entry.grant.token)) {
                this.remove(entry);
            }
        }
        for (const grant of grants) {
            if (
                this.active.has(grant.object) || grant.owner === this.own && this.attempt?.request.id !== grant.request
            ) {
                continue;
            }
            this.active.set(grant.object, { grant, until: 0 });
            if (grant.owner === this.own) {
                this.attempt?.result.resolve(true);
            }
            this.session.changed();
        }
    }
    receive(sender: string, data: Extract<Signal, { kind: 'lease-live'; }>) {
        this.prune();
        const now = performance.now();
        if (data.round !== this.session.round() || this.host && (data.stamp > now || now - data.stamp > duration)) {
            return;
        }
        for (const entry of this.active.values()) {
            if (entry.grant.owner === sender && entry.grant.token === data.token) {
                // Bound the lifetime to the echoed host pulse, not the time a delayed packet arrived.
                entry.until = Math.max(entry.until, data.stamp + duration);
                if (data.preview && !jsonEquals(data.preview, entry.preview)) {
                    entry.preview = data.preview;
                    this.session.changed();
                }
            }
        }
    }
    beat() {
        this.prune();
        if (!this.attempt) {
            return;
        }
        const entry = this.active.get(this.attempt.request.object);
        if (entry?.grant.owner === this.own) {
            this.session.live({
                kind: 'lease-live',
                round: this.session.round(),
                stamp: this.stamp,
                token: entry.grant.token,
                ...(entry.preview ? { preview: entry.preview } : {})
            });
        }
        else if (this.attempt.until <= performance.now()) {
            this.release();
        }
    }
}
