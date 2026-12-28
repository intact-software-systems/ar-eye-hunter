import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { FjordWorld } from '../../world/fjord-world.ts';
import type { Proposal, Revision } from '../room-document.ts';
import { mergeWorld } from './merge-world.ts';
import { unpackWorld } from './world-packet.ts';

export class RevisionHistory {
    async merge(proposal: Proposal) {
        if (proposal.id === 'restore' || proposal.base < this.restoredAt) {
            return 'The room has been restored. Check the current version and try again.';
        }
        const base = this.get(proposal.base);
        if (!base || !this.current) {
            return 'That revision expired. Repeat the edit.';
        }
        const decoded = await unpackWorld(proposal.data);
        if (!decoded.right) {
            return decoded.left;
        }
        const result = mergeWorld(base, this.current.world, decoded.right);
        if (!result.right) {
            return result.left;
        }
        return result.right;
    }
    private readonly history = new Map<number, FjordWorld>();
    restoredAt = 0;
    current: Revision | undefined;
    get versions() {
        return Array.from(this.history, ([revision, world]) => ({ revision, world })).reverse();
    }
    get(revision: number) {
        return this.history.get(revision);
    }
    unchangedSince(object: string, base: number) {
        const current = this.current?.world.objects.find((item) => item.id === object);
        if (base < this.restoredAt || !current || !this.history.has(base)) {
            return false;
        }
        for (const [revision, world] of this.history) {
            if (revision >= base && !jsonEquals(current, world.objects.find((item) => item.id === object))) {
                return false;
            }
        }
        return true;
    }
    accept(entry: Revision, restore: number) {
        const replaced = restore > this.restoredAt;
        if (replaced) {
            this.restoredAt = restore;
        }
        this.current = entry;
        this.history.set(entry.revision, entry.world);
        if (this.history.size > 16) {
            this.history.delete(this.history.keys().next().value!);
        }
        return replaced;
    }
}
