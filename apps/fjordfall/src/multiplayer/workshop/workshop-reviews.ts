import { jsonEquals } from '@shared/repository/state-utils.ts';

import { replaceObject, type FjordWorld, type WorldObject } from '../../world/fjord-world.ts';
import { unpackWorld } from '../publication/world-packet.ts';
import type { Proposal, RoomDocument } from '../room-document.ts';
import type { RoomLeases } from './room-leases.ts';

function addsPart(original: WorldObject, item: WorldObject) {
    return item.parts?.some((part) => !part.whole && !original.parts?.some((previous) => previous.id === part.id));
}

interface Submission {
    readonly sender: string;
    readonly proposal: Proposal;
    readonly original: WorldObject;
    readonly item: WorldObject;
    readonly expires: number;
}

interface Review {
    readonly submission: Submission;
    readonly decision: PromiseWithResolvers<string | true>;
}

export class WorkshopReviews {
    required = false;
    private readonly waiting = new Map<string, Review>();
    private readonly leases: RoomLeases;
    private readonly document: RoomDocument;
    private readonly changed: () => void;

    constructor(leases: RoomLeases, document: RoomDocument, changed: () => void) {
        this.leases = leases;
        this.document = document;
        this.changed = changed;
    }

    get pending() {
        return Array.from(this.waiting.values(), (entry) => entry.submission);
    }

    requiresApproval(world: FjordWorld) {
        const originals = new Map(this.document.head!.world.objects.map((item) => [item.id, item]));
        return world.objects.some((item) => {
            const original = originals.get(item.id);
            return original &&
                (addsPart(original, item) ||
                    this.required &&
                        (!jsonEquals(original.sketch, item.sketch) || !jsonEquals(original.parts, item.parts)));
        });
    }

    private grant(sender: string, proposal: Proposal) {
        return this.leases.snapshot().find((grant) => grant.owner === sender && grant.token === proposal.lease);
    }

    async request(sender: string, proposal: Proposal) {
        const grant = this.grant(sender, proposal);
        if (!grant || this.waiting.has(sender)) {
            return 'Finish the current workshop review first.';
        }
        const base = this.document.versions.find((version) => version.revision === proposal.base)?.world;
        const original = base?.objects.find((item) => item.id === grant.object);
        if (!base || !original) {
            return 'That version expired. Reopen the workshop.';
        }

        const decoded = await unpackWorld(proposal.data);
        if (!decoded.right) {
            return decoded.left;
        }
        const item = decoded.right.objects.find((item) => item.id === grant.object);
        if (!item || !jsonEquals(decoded.right, replaceObject(base, item))) {
            return 'Submit just the edited creation for review.';
        }
        if (this.waiting.has(sender) || !this.grant(sender, proposal)) {
            return 'Editing access changed. Reopen the workshop.';
        }

        // Contributors can add a piece even when regular edits are live.
        if (!this.required && !addsPart(original, item)) {
            return false;
        }
        const decision = Promise.withResolvers<string | true>();
        const submission = { sender, proposal, item, original, expires: performance.now() + 60000 };
        this.waiting.set(sender, { submission, decision });
        this.changed();
        return decision.promise;
    }

    decide(submission: Submission, approve: boolean) {
        const review = this.waiting.get(submission.sender);
        if (review?.submission !== submission) {
            return;
        }
        this.waiting.delete(submission.sender);
        if (!this.grant(submission.sender, submission.proposal) || performance.now() >= submission.expires) {
            review.decision.resolve('Workshop review expired. Check access and try again.');
        }
        else {
            review.decision.resolve(approve ? true : 'The owner returned your draft. Open Create to revise it.');
        }
        this.changed();
    }

    prune() {
        for (const submission of this.pending) {
            if (!this.grant(submission.sender, submission.proposal) || performance.now() >= submission.expires) {
                this.decide(submission, false);
            }
        }
    }
}
