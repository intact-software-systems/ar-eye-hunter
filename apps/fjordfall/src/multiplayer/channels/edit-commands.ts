import { ProposalInbox } from '../publication/transfer.ts';
import type { RoomSession } from '../room-session.ts';
import { absentSender, type Command, type Verdict } from './room-protocol.ts';

export class EditCommands {
    private readonly room: RoomSession;
    constructor(room: RoomSession) {
        this.room = room;
    }
    readonly inbox = new ProposalInbox();
    private readonly seen = new Set<string>();
    async command(sender: string, command: Command): Promise<Verdict | undefined> {
        if (this.room.closed || this.room.offline || !this.room.host) {
            return;
        }
        if (command.kind === 'depart') {
            if (command.round === this.room.round) {
                this.room.access.depart(sender);
                this.room.leases.depart(sender);
                this.room.presence.present.delete(sender);
                this.room.refreshControls();
                this.room.play?.command(sender, command);
            }
            return;
        }
        const admission = this.room.access.admit(sender, !!this.room.play);
        if (!admission) {
            if (command.kind === 'edit') {
                const error = admission === undefined ? absentSender : 'The room is full or closed to late joiners.';
                return { id: command.proposal.id, revision: this.room.head.revision, error };
            }
            return;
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
            if (this.room.play || command.round !== this.room.round) {
                return;
            }
            if (!this.room.access.canEdit(sender)) {
                return {
                    id: command.part.id,
                    revision: this.room.head.revision,
                    error: this.room.access.editRefusal(sender)
                };
            }
            const proposal = await this.inbox.add(sender, command.part);
            if (proposal) {
                return this.command(sender, { kind: 'edit', round: command.round, proposal });
            }
            return;
        }
        if (command.kind !== 'edit') {
            this.room.play?.command(sender, command);
            return;
        }
        return this.submitEdit(sender, command);
    }

    private async submitEdit(sender: string, command: Extract<Command, { kind: 'edit'; }>) {
        const key = sender + '/' + command.proposal.id;
        if (this.seen.has(key)) {
            return;
        }
        this.seen.add(key);
        if (this.seen.size > 1024) {
            this.seen.delete(this.seen.values().next().value!);
        }
        let refusal = '';
        let approved = false;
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
            if (this.room.closed || this.room.offline || this.room.play || command.round !== this.room.round) {
                return false;
            }
            if (!this.room.access.allows(sender, this.room.head.world, world)) {
                refusal = this.room.access.editRefusal(sender);
                return false;
            }
            return this.room.leases.allows(sender, world, command.proposal);
        });
        if (!error && command.proposal.lease) {
            this.room.leases.accepted(sender, command.proposal.lease);
        }
        return { id: command.proposal.id, revision: this.room.head.revision, error: refusal || error || '' };
    }
}
