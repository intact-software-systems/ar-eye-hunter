import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import type { Command, LeaseGrant, LeasePreview, Signal } from '../channels/room-protocol.ts';
import type { RoomIdentity } from '../connect-room.ts';
import type { HostPermissions } from '../host-permissions.ts';
import type { Proposal, RoomDocument } from '../room-document.ts';
import { duration, LeaseClaims } from './lease-claims.ts';
import { leasePreview } from './lease-preview.ts';
import { applyGrants, receivePreview } from './lease-replication.ts';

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

export class RoomLeases {
    readonly session: Session;
    readonly host: boolean;
    readonly own: string;
    readonly active = new Map<string, Active>();
    private readonly claims: LeaseClaims;

    attempt?: Attempt;
    private seq = 0;
    private stamp = 0;
    constructor(session: Session) {
        this.session = session;
        this.own = session.identity.own;
        this.host = this.own === session.identity.director;
        this.claims = new LeaseClaims(this);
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
    canEdit(owner: string, object: string) {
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
            entry.preview = leasePreview(item);
        }
    }
    remove(entry: Active) {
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
        this.claims.clear();
    }
    depart(sender: string) {
        this.claims.depart(sender);

        for (const entry of this.active.values()) {
            if (entry.grant.owner === sender) {
                this.remove(entry);
            }
        }
    }
    prune() {
        this.claims.prune();

        for (const entry of this.active.values()) {
            if (!this.valid(entry)) {
                this.remove(entry);
            }
        }
    }
    command(owner: string, request: Extract<Command, { kind: 'lease'; }>) {
        return this.claims.command(owner, request);
    }
    allows(owner: string, world: FjordWorld, proposal: Proposal) {
        return this.claims.allows(owner, world, proposal);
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
        applyGrants(this, grants);
    }
    receive(sender: string, data: Extract<Signal, { kind: 'lease-live'; }>) {
        receivePreview(this, sender, data);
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
