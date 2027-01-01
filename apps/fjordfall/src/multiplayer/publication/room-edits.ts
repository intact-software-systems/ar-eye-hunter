import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { FjordWorld } from '../../world/fjord-world.ts';
import { absentSender, type Verdict } from '../channels/room-protocol.ts';
import type { ArrivedDrawing, Proposal, Revision } from '../room-document.ts';
import { ArrivalWait } from './arrival-wait.ts';
import { isUnconfirmed, type EditOnItsWay } from './is-unconfirmed.ts';
import { mergeWorld } from './merge-world.ts';
import { packetLimit, packWorld, transferLimit } from './world-packet.ts';

interface PendingEdit extends EditOnItsWay {
    lease?: string;
    nextLease?: string;
    id: string;
    base: Revision;
    sent: FjordWorld;
    latest: FjordWorld;
    accepted?: number;
    proposal?: Proposal;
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
    private ownRevisions = 0;
    private observed?: Revision;
    private readonly current: () => Revision;
    private readonly submitProposal: (proposal: Proposal) => Promise<void>;
    private readonly changed: (change: RoomChange) => void;
    private readonly arrived: (() => ArrivedDrawing) | undefined;
    /** `arrived` tells a guest what reached its page. The host publishes its edits itself, so they need no confirmation. */
    constructor(
        current: () => Revision,
        submitProposal: (proposal: Proposal) => Promise<void>,
        changed: (change: RoomChange) => void,
        arrived?: () => ArrivedDrawing
    ) {
        this.current = current;
        this.submitProposal = submitProposal;
        this.changed = changed;
        this.arrived = arrived;
    }
    clear() {
        this.pending = undefined;
    }
    expire(now: number) {
        const edit = this.pending;
        if (!edit) {
            return;
        }
        if (this.arrived && isUnconfirmed(edit, this.arrived(), now)) {
            this.reject(edit.id, 'Edit unconfirmed. Check the room and try again.');
        }
        else if (edit.undelivered && !edit.sending) {
            void this.send(edit, edit.undelivered);
        }
    }
    /** What the player sees: their latest change, on its way or not. */
    get shown() {
        return this.pending?.latest ?? this.current().world;
    }
    /** What the player sees together with what others changed meanwhile, for a copy when nothing more will arrive. */
    computeCopy() {
        const { pending } = this;
        const { world } = this.current();
        return pending ? mergeWorld(pending.base.world, world, pending.latest).right ?? pending.latest : world;
    }
    get lastConfirmation() {
        return this.confirmation;
    }
    get saving() {
        return !!this.pending;
    }
    /** The room's revision without this player's own ones: it moves when someone else changes the room. */
    get peerRevision() {
        return this.current().revision - this.ownRevisions;
    }
    /** Whether the player changed what they edit in `mode` after their pending edit went out. */
    hasUnsent(mode: 'Draw' | 'Build') {
        if (!this.pending) {
            return false;
        }
        const { latest, sent } = this.pending;
        return mode === 'Draw'
            ? !jsonEquals(latest.sketch, sent.sketch)
            : !jsonEquals({ ...latest, sketch: sent.sketch }, sent);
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
        edit.wait = this.startWait();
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
        const pending: PendingEdit = {
            lease,
            id: crypto.randomUUID(),
            base: head,
            sent: world,
            latest: world,
            wait: this.startWait(),
            parts: 1
        };
        this.pending = pending;
        void this.submit(pending).catch(() => this.reject(pending.id, 'Could not send the edit.'));
    }
    private startWait() {
        return new ArrivalWait(performance.now(), this.arrived?.().updates ?? 0);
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
        edit.parts = Math.ceil(data.length / packetLimit);
        await this.send(edit, proposal);
        edit.wait.restartQuiet(performance.now());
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
        this.ownRevisions++;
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
