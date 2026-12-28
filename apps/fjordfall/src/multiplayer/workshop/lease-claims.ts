import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { FjordWorld } from '../../world/fjord-world.ts';
import type { Command } from '../channels/room-protocol.ts';
import type { Proposal } from '../room-document.ts';
import type { RoomLeases } from './room-leases.ts';

export const duration = 4000;
export class LeaseClaims {
    private readonly leases: RoomLeases;
    constructor(leases: RoomLeases) {
        this.leases = leases;
    }
    private readonly serial = new Map<string, number>();
    private readonly queued = new Map<string, Extract<Command, { kind: 'lease'; }>>();
    clear() {
        this.serial.clear();
        this.queued.clear();
    }
    depart(sender: string) {
        this.serial.set(sender, Number.MAX_SAFE_INTEGER);
        this.queued.delete(sender);
    }
    prune() {
        for (const [owner, request] of this.queued) {
            if (!this.leases.canEdit(owner, request.object)) {
                this.queued.delete(owner);
            }
        }
    }
    async command(owner: string, request: Extract<Command, { kind: 'lease'; }>) {
        const { object, seq, base, id, round, stamp } = request;
        if (!this.leases.host || round !== this.leases.session.round() || seq <= (this.serial.get(owner) ?? 0)) {
            return false;
        }
        this.serial.set(owner, seq);
        this.queued.delete(owner);
        if (request.operation === 'release') {
            const entry = this.leases.active.get(object);
            if (entry?.grant.owner === owner && entry.grant.request === id) {
                this.leases.remove(entry);
            }
            return true;
        }
        if (!this.leases.session.available() || !this.leases.canEdit(owner, object)) {
            return false;
        }
        this.queued.set(owner, request);
        let granted = false;
        // A new lease must see the accepted head even when a publication is already in flight.
        await this.leases.session.document.onTurn(() => {
            this.leases.prune();
            // Losing permission cancels this request even if access returns before its turn.
            if (this.queued.get(owner) !== request) {
                return;
            }
            this.queued.delete(owner);
            const now = performance.now();
            if (
                !this.leases.session.available() || round !== this.leases.session.round() ||
                stamp > now || now - stamp > duration || this.leases.active.has(object) ||
                this.leases.snapshot().some((entry) => entry.owner === owner) ||
                !this.leases.session.document.unchangedSince(object, base)
            ) {
                return;
            }
            const grant = { owner, object, base, request: id, token: crypto.randomUUID() };
            this.leases.active.set(object, { grant, until: now + duration });
            granted = true;
            if (owner === this.leases.own) {
                this.leases.attempt?.result.resolve(true);
            }
            this.leases.session.changed();
        });
        return granted;
    }
    allows(owner: string, world: FjordWorld, proposal: Proposal) {
        this.leases.prune();
        const current = this.leases.session.document.head!.world;
        let matched = proposal.lease === undefined;
        for (const { grant } of this.leases.active.values()) {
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
}
