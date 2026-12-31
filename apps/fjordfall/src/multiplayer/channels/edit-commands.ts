import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';

import { ProposalInbox } from '../publication/transfer.ts';
import type { Proposal } from '../room-document.ts';
import type { RoomSession } from '../room-session.ts';
import { absentSender, type Command, type Verdict } from './room-protocol.ts';

/** The one under way, and one more: a guest who was away for a moment draws on while their earlier edit still waits. */
const editsAtMost = 2;

export class EditCommands {
    private readonly room: RoomSession;
    constructor(room: RoomSession) {
        this.room = room;
    }
    readonly inbox = new ProposalInbox();
    private readonly seen = new Set<string>();
    /** The edits of each account, one after another, also over several sessions. */
    private readonly edits = new KeyedSerialRuns<string>();
    async command(sender: string, command: Command): Promise<Verdict | undefined> {
        if (this.room.closed || !this.room.host) {
            return;
        }
        if (this.room.offline) {
            return this.room.returning ? this.refuseEdit(command, absentSender) : undefined;
        }
        if (command.kind === 'depart') {
            await this.depart(sender, command);
            return;
        }
        const admission = this.room.access.admit(sender, !!this.room.play);
        if (!admission) {
            const full = 'The room is full or closed to late joiners.';
            return this.refuseEdit(command, admission === undefined ? absentSender : full);
        }
        if (command.kind === 'lease') {
            const granted = await this.room.leases.command(sender, command);
            return {
                id: command.id,
                revision: this.room.head.revision,
                error: granted ? '' : 'This creation is unavailable.'
            };
        }
        if (command.kind === 'chunk') {
            if (
                this.room.play || command.round !== this.room.round ||
                this.seen.has(toEditKey(sender, command.part))
            ) {
                return;
            }
            if (!this.room.access.canEdit(sender)) {
                return {
                    id: command.part.id,
                    revision: this.room.head.revision,
                    error: this.room.access.editRefusal(sender)
                };
            }
            const proposal = await this.inbox.add(this.room.access.account(sender), command.part);
            if (proposal) {
                // Admitted with its last part: it counts also when the guest has left meanwhile.
                return this.submitEdit(sender, { kind: 'edit', round: command.round, proposal });
            }
            // The last part leaves the edit incomplete when the host missed an earlier one.
            return this.refuseEdit(command, absentSender);
        }
        if (command.kind !== 'edit') {
            this.room.play?.command(sender, command);
            return;
        }
        return this.submitEdit(sender, command);
    }

    /**
     * Whoever leaves is gone at once. The creation they have open is kept for the edits that still wait, but no longer
     * than its lease lasts: about 4 s after their last heartbeat. An edit of it whose turn comes later is lost.
     */
    private async depart(sender: string, command: Extract<Command, { kind: 'depart'; }>) {
        if (command.round !== this.room.round) {
            return;
        }
        this.room.access.depart(sender);
        this.room.presence.present.delete(sender);
        this.room.refreshControls();
        this.room.play?.command(sender, command);
        await this.edits.whenIdle(this.room.access.account(sender));
        this.room.leases.depart(sender);
    }

    /** Answers a divided edit once, at its last part, so that the sender does not start again while parts still arrive. */
    private refuseEdit(command: Command, error: string): Verdict | undefined {
        const { revision } = this.room.head;
        if (command.kind === 'edit') {
            return { id: command.proposal.id, revision, error };
        }
        if (command.kind === 'chunk' && command.part.index === command.part.manifest.count - 1) {
            return { id: command.part.id, revision, error };
        }
    }

    private async submitEdit(sender: string, command: Extract<Command, { kind: 'edit'; }>) {
        const key = toEditKey(sender, command.proposal);
        if (this.seen.has(key)) {
            return;
        }
        const account = this.room.access.account(sender);
        if (this.edits.getPendingCount(account) >= editsAtMost) {
            return {
                id: command.proposal.id,
                revision: this.room.head.revision,
                error: this.room.access.editRefusal(sender)
            };
        }
        this.seen.add(key);
        if (this.seen.size > 1024) {
            this.seen.delete(this.seen.values().next().value!);
        }
        return this.edits.run(account, () => this.applyEdit(sender, command));
    }

    private async applyEdit(sender: string, command: Extract<Command, { kind: 'edit'; }>): Promise<Verdict> {
        let refusal = '';
        let approved = false;
        let holdsLeases = false;
        const guest = sender !== this.room.identity.own;
        if (guest && command.proposal.lease) {
            const result = await this.room.reviews.request(sender, command.proposal);
            if (typeof result === 'string') {
                return { id: command.proposal.id, revision: this.room.head.revision, error: result };
            }
            approved = result === true;
        }
        const error = await this.room.document.propose(command.proposal, (world) => {
            if (
                !approved && guest &&
                ((command.proposal.lease && this.room.reviews.required) || this.room.reviews.requiresApproval(world))
            ) {
                refusal = 'Use Edit creation to submit shape changes for owner review.';
                return false;
            }
            // Out of reach the edit goes on waiting: it is sent once the host is back.
            if (this.room.closed || this.room.play || command.round !== this.room.round) {
                return false;
            }
            if (!this.room.access.allows(sender, this.room.head.world, world)) {
                refusal = this.room.access.editRefusal(sender);
                return false;
            }
            // A connection lost meanwhile ends every lease, but not an edit whose turn had begun.
            holdsLeases ||= this.room.leases.allows(sender, world, command.proposal);
            return holdsLeases;
        });
        if (!error && command.proposal.lease) {
            this.room.leases.accepted(sender, command.proposal.lease);
        }
        return { id: command.proposal.id, revision: this.room.head.revision, error: refusal || error || '' };
    }
}

function toEditKey(sender: string, { id }: Pick<Proposal, 'id'>) {
    return sender + '/' + id;
}
