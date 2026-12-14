import type { FjordWorld } from '../world/fjord-world.ts';
import { mergeWorld } from './merge-world.ts';
import type { Proposal, Revision } from './room-document.ts';
import type { Verdict } from './room-protocol.ts';
import { packWorld, transferLimit } from './world-packet.ts';

interface PendingEdit {
    reviewing?: boolean;
    lease?: string;
    nextLease?: string;
    id: string;
    base: number;
    sent: FjordWorld;
    latest: FjordWorld;
    expires: number;
    accepted?: number;
}
export interface RoomChange {
    world?: FjordWorld;
    notice?: string;
    playing?: boolean;
    resetHistory?: boolean;
}

export class RoomEdits {
    private pending?: PendingEdit;
    private readonly current: () => Revision;
    private readonly submitProposal: (proposal: Proposal) => Promise<void>;
    private readonly changed: (change: RoomChange) => void;
    constructor(
        current: () => Revision,
        submitProposal: (proposal: Proposal) => Promise<void>,
        changed: (change: RoomChange) => void
    ) {
        this.current = current;
        this.submitProposal = submitProposal;
        this.changed = changed;
    }
    clear() {
        this.pending = undefined;
    }
    expire(now: number) {
        if (this.pending && now > this.pending.expires) {
            this.reject(this.pending.id, 'Edit unconfirmed. Check the room and try again.');
        }
    }
    get saving() {
        return !!this.pending;
    }
    get waitingForOwner() {
        return !!this.pending?.reviewing;
    }
    reviewing(ids: readonly string[]) {
        const edit = this.pending;
        if (!edit?.lease || edit.reviewing || !ids.includes(edit.id)) {
            return;
        }
        edit.reviewing = true;
        edit.expires = performance.now() + 65000;
        this.changed({});
    }
    edit(world: FjordWorld, lease?: string) {
        if (this.pending) {
            this.pending.latest = world;
            this.pending.nextLease ??= lease;
            return;
        }
        const pending = {
            lease,
            id: crypto.randomUUID(),
            base: this.current().revision,
            sent: world,
            latest: world,
            expires: performance.now() + 8000
        };
        this.pending = pending;
        void this.submit(pending).catch(() => this.reject(pending.id, 'Could not send the edit.'));
    }
    private async submit(edit: PendingEdit) {
        const base = edit.base;
        const data = await packWorld(edit.sent);
        if (this.pending !== edit) {
            return;
        }
        if (data.length > transferLimit) {
            return this.reject(edit.id, 'Too large for a room. Simplify the drawing.');
        }
        await this.submitProposal({ base, data, id: edit.id, ...(edit.lease ? { lease: edit.lease } : {}) });
    }
    private reject(id: string, notice: string) {
        if (this.pending?.id !== id) {
            return;
        }
        this.pending = undefined;
        this.changed({ world: this.current().world, notice, resetHistory: true });
    }
    receive(entry: Revision, restored = false) {
        if (restored) {
            this.clear();
            return this.changed({
                world: entry.world,
                resetHistory: true,
                notice: 'The owner restored an earlier version.'
            });
        }
        const edit = this.pending;
        if (!edit) {
            return this.changed({ world: entry.world, resetHistory: false });
        }
        if (edit.id !== entry.author && (!edit.accepted || entry.revision < edit.accepted)) {
            return;
        }
        this.pending = undefined;
        const rebased = mergeWorld(edit.sent, entry.world, edit.latest);
        if (rebased.right && edit.latest !== edit.sent) {
            this.edit(rebased.right, edit.nextLease);
        }
        this.changed({
            world: rebased.right ?? entry.world,
            notice: rebased.left ?? '',
            resetHistory: !rebased.right
        });
    }
    verdict(result: Verdict) {
        if (this.pending?.id !== result.id) {
            return;
        }
        if (result.error) {
            return this.reject(result.id, result.error);
        }
        this.pending.accepted = result.revision;
        if (this.current().revision >= result.revision) {
            this.receive(this.current());
        }
    }
}
