import type { FjordWorld } from '../../world/fjord-world.ts';
import { absentSender, type Verdict } from '../channels/room-protocol.ts';
import type { Proposal, Revision } from '../room-document.ts';
import { mergeWorld } from './merge-world.ts';
import { packWorld, transferLimit } from './world-packet.ts';

interface PendingEdit {
    reviewing?: boolean;
    lease?: string;
    nextLease?: string;
    id: string;
    base: Revision;
    sent: FjordWorld;
    latest: FjordWorld;
    expires: number;
    accepted?: number;
    proposal?: Proposal;
    /** The proposal, or a part of it, is still going out. */
    sending?: boolean;
    /** The proposal did not reach the host. The next heartbeat sends it again, until the edit expires. */
    undelivered?: Proposal;
}
export type PeerEdit = 'gap' | { readonly before: FjordWorld; readonly after: FjordWorld; };

export interface RoomChange {
    peerEdit?: PeerEdit;
    world?: FjordWorld;
    notice?: string;
    playing?: boolean;
    resetHistory?: boolean;
}

export class RoomEdits {
    private pending?: PendingEdit;
    private confirmation = '';
    private observed?: Revision;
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
        else if (this.pending?.undelivered && !this.pending.sending) {
            void this.send(this.pending, this.pending.undelivered);
        }
    }
    get lastConfirmation() {
        return this.confirmation;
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
        const head = this.current();
        this.observed = head;
        const pending = {
            lease,
            id: crypto.randomUUID(),
            base: head,
            sent: world,
            latest: world,
            expires: performance.now() + 8000
        };
        this.pending = pending;
        void this.submit(pending).catch(() => this.reject(pending.id, 'Could not send the edit.'));
    }
    private async submit(edit: PendingEdit) {
        const base = edit.base.revision;
        const data = await packWorld(edit.sent);
        if (this.pending !== edit) {
            return;
        }
        if (data.length > transferLimit) {
            return this.reject(edit.id, 'Too large for a room. Simplify the drawing.');
        }
        const proposal = { base, data, id: edit.id, ...(edit.lease ? { lease: edit.lease } : {}) };
        edit.proposal = proposal;
        await this.send(edit, proposal);
    }
    private async send(edit: PendingEdit, proposal: Proposal) {
        edit.undelivered = undefined;
        edit.sending = true;
        try {
            await this.submitProposal(proposal);
        }
        catch {
            edit.undelivered = proposal;
        }
        finally {
            edit.sending = false;
        }
    }
    private reject(id: string, notice: string) {
        if (this.pending?.id !== id) {
            return;
        }
        this.pending = undefined;
        this.changed({ world: this.current().world, notice, resetHistory: true });
    }
    receive(entry: Revision, restored = false) {
        const previous = this.observed;
        const edit = this.pending;
        // The missing revision could be our own. Wait for its verdict or another head before judging the gap.
        if (
            !restored && edit && !edit.accepted && edit.id !== entry.author &&
            previous && entry.revision === previous.revision + 2
        ) {
            return;
        }
        this.observed = entry;
        if (restored) {
            this.clear();
            return this.changed({
                world: entry.world,
                resetHistory: true,
                notice: 'The owner restored an earlier version.'
            });
        }
        const peerEdit = resolvePeerEdit(previous, entry, edit);
        if (!edit) {
            return this.changed({ world: entry.world, resetHistory: false, peerEdit });
        }
        if (edit.id !== entry.author && (!edit.accepted || entry.revision < edit.accepted)) {
            // Preserve the optimistic view but observe each accepted revision before a later one hides it.
            if (peerEdit) {
                this.changed({ peerEdit });
            }
            return;
        }
        this.pending = undefined;
        const rebased = mergeWorld(edit.sent, entry.world, edit.latest);
        if (rebased.right && edit.latest !== edit.sent) {
            this.edit(rebased.right, edit.nextLease);
        }
        const revision = edit.id === entry.author ? entry.revision : edit.accepted;
        this.confirmation = edit.lease && revision && !rebased.left
            ? 'Changes accepted in shared version ' + revision + '.'
            : '';
        this.changed({
            peerEdit,
            world: rebased.right ?? entry.world,
            notice: rebased.left ?? this.confirmation,
            resetHistory: !rebased.right
        });
    }
    verdict(result: Verdict) {
        if (this.pending?.id !== result.id) {
            return;
        }
        if (result.error === absentSender) {
            this.pending.undelivered = this.pending.proposal;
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

function resolvePeerEdit(
    previous: Revision | undefined,
    entry: Revision,
    edit: PendingEdit | undefined
): PeerEdit | undefined {
    if (!previous || entry.revision <= previous.revision) {
        return;
    }
    const own = edit?.id === entry.author;
    if (entry.revision === previous.revision + 1) {
        return own ? undefined : { before: previous.world, after: entry.world };
    }
    if (!edit || entry.revision !== previous.revision + 2 || (!own && edit.accepted !== previous.revision + 1)) {
        return 'gap';
    }
    // Replay our proposal on the last observed head to isolate the single peer change in either order.
    const before = previous.revision === edit.base.revision
        ? edit.sent
        : mergeWorld(edit.base.world, previous.world, edit.sent).right;
    return before ? { before, after: entry.world } : 'gap';
}
