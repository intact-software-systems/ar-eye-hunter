import type { RallarCrdtDocument } from '@shared-web/browser/rallar-crdt.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { runWithClaimableDeadline } from '@shared/resilience/timing/run-with-claimable-deadline.ts';

import type { FjordWorld } from '../world/fjord-world.ts';
import { hasSoloDesign, soloDesignNotice } from '../world/solo-design.ts';
import { mergeWorld } from './merge-world.ts';
import {
    combineTransfer,
    revisionDigest,
    splitTransfer,
    type Manifest
} from './transfer.ts';
import {
    packetLimit,
    packWorld,
    transferLimit,
    unpackWorld
} from './world-packet.ts';

export interface Proposal {
    readonly lease?: string;
    readonly base: number;
    readonly data: string;
    readonly id: string;
}
export interface Revision {
    readonly revision: number;
    readonly world: FjordWorld;
    readonly author: string;
}

type Board =
    & Partial<
        Record<'head', {
            revision: number;
            data: string;
            author: string;
            epoch: number;
            manifest?: Pick<Manifest, 'count' | 'digest'>;
        }>
    >
    & Record<`chunk${number}`, string>;

interface ExpectedHead {
    readonly revision: number;
    readonly ready: PromiseWithResolvers<void>;
}

export class RoomDocument {
    private readonly timers = createDefaultTimers();
    private readonly waiting = new Set<ExpectedHead>();
    private interrupted = false;
    private readonly history = new Map<number, FjordWorld>();
    private restoredAt = 0;
    private readonly queue = new KeyedSerialRuns<string>();
    private readonly document: RallarCrdtDocument<Board>;
    private readonly epoch: number;
    private advertised?: { revision: number; digest: string; restoredAt: number; };
    get lastRestore() {
        return this.restoredAt;
    }
    private pending?: Board;
    private fingerprint = '';
    get digest() {
        return this.fingerprint;
    }
    private current: Revision | undefined;
    private readonly receive: (entry: Revision, restored: boolean) => void;
    private stop: (() => void) | undefined;
    private closed = false;
    private constructor(
        document: RallarCrdtDocument<Board>,
        epoch: number,
        receive: (entry: Revision, restored: boolean) => void
    ) {
        this.document = document;
        this.epoch = epoch;
        this.receive = receive;
    }
    static async open(roomRef: GroupRef, epoch: number, receive: (entry: Revision, restored: boolean) => void) {
        const doc = await rallar.crdt.open<Board>('fjordfall', {
            documentType: 'fjordfall',
            documentId: roomRef.groupId,
            scope: { kind: 'room', roomRef },
            transport: 'ws',
            initialValue: {},
            persist: false,
            tabSync: false
        });
        return new RoomDocument(doc, epoch, receive);
    }
    get head() {
        return this.current;
    }
    get versions() {
        return Array.from(this.history, ([revision, world]) => ({ revision, world })).reverse();
    }
    restore(revision: number, expected: number, unavailable: () => string | undefined) {
        return this.queue.run('edits', async () => {
            const issue = unavailable();
            if (issue) {
                return issue;
            }
            if (this.current?.revision !== expected) {
                return 'The room changed. Preview the version again.';
            }
            const world = this.history.get(revision);
            if (!world || revision >= expected) {
                return 'That version expired or is already current.';
            }
            return this.write(world, 'restore', () => !unavailable());
        });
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

    get failed() {
        return this.interrupted || this.document.failedPendingUpdates().some((failure) => !failure.retryable);
    }

    follow() {
        return this.sync(1);
    }

    async sync(revision: number) {
        const expected = { revision, ready: Promise.withResolvers<void>() };
        this.waiting.add(expected);
        try {
            const result = await runWithClaimableDeadline(this.timers, 10000, () => this.catchUp(expected));
            if (result.kind === 'expired' || this.closed || this.failed) {
                throw new Error('Could not load the latest drawing. Leave and rejoin the room.');
            }
        }
        catch (error) {
            this.interrupted = true;
            throw error;
        }
        finally {
            this.waiting.delete(expected);
        }
    }

    private async catchUp(expected: ExpectedHead) {
        const result = await this.document.sync({ reason: 'fjordfall-catch-up' });
        if (result.status !== 'synced' || this.closed || this.failed) {
            throw new Error('Room sync failed. Leave and rejoin the room.');
        }
        // The sync request can finish before the reply. Subscription also delivers the current snapshot.
        this.stop ??= this.document.subscribe((snapshot) => this.read(snapshot.value));
        if ((this.current?.revision ?? 0) < expected.revision) {
            await expected.ready.promise;
        }
    }

    // Room members can write to the shared map. Only a matching director heartbeat authorizes a head.
    async confirm(revision: number, digest: string, restoredAt = 0) {
        if (
            restoredAt > revision || revision <= (this.current?.revision ?? 0) ||
            revision < (this.advertised?.revision ?? 0)
        ) {
            return;
        }
        this.advertised = { revision, digest, restoredAt };
        if (this.pending) {
            await this.read(this.pending);
        }
    }
    private async read(board: Board) {
        if (this.closed || this.interrupted) {
            return;
        }
        const head = board?.head;
        if (
            !head || head.epoch !== this.epoch || !Number.isSafeInteger(head.revision) ||
            head.revision <= (this.current?.revision ?? 0) || typeof head.data !== 'string' ||
            typeof head.author !== 'string' || head.author.length > 128
        ) {
            return;
        }
        this.pending = board;
        if (head.revision !== this.advertised?.revision) {
            return;
        }
        let data = head.data;
        if (head.manifest) {
            const count = head.manifest.count;
            if (!Number.isInteger(count) || count < 1 || count > 128) {
                return;
            }
            const result = await combineTransfer(
                head.manifest,
                Array.from({ length: count }, (_, i) => board[`chunk${(head.revision % 2) * 128 + i}`] ?? '')
            );
            if (!result) {
                return;
            }
            data = result;
        }
        else if (data.length > packetLimit) {
            return;
        }
        const digest = await revisionDigest({ ...head, data });
        if (digest !== this.advertised?.digest) {
            return;
        }
        const world = (await unpackWorld(data)).right;
        if (world && head.revision > (this.current?.revision ?? 0) && digest === this.advertised?.digest) {
            this.fingerprint = digest;
            if (this.pending === board) {
                this.pending = undefined;
            }
            this.accept({ revision: head.revision, world, author: head.author });
        }
    }
    private accept(entry: Revision) {
        if (this.closed || this.failed) {
            return;
        }
        const restore = entry.author === 'restore' ? entry.revision : this.advertised?.restoredAt ?? 0;
        const replaced = restore > this.restoredAt;
        if (replaced) {
            this.restoredAt = restore;
        }
        this.current = entry;
        this.history.set(entry.revision, entry.world);
        if (this.history.size > 16) {
            this.history.delete(this.history.keys().next().value!);
        }
        this.receive(entry, replaced);
        for (const expected of this.waiting) {
            if (entry.revision >= expected.revision) {
                expected.ready.resolve();
            }
        }
    }
    seed(world: FjordWorld) {
        return this.write(world, 'seed');
    }
    propose(proposal: Proposal, canEdit: (world: FjordWorld) => boolean) {
        return this.queue.run('edits', () => this.applyProposal(proposal, canEdit));
    }

    private async applyProposal(proposal: Proposal, canEdit: (world: FjordWorld) => boolean) {
        if (proposal.id === 'restore' || proposal.base < this.restoredAt) {
            return 'The room has been restored. Check the current version and try again.';
        }
        const base = this.history.get(proposal.base);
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
        if (!canEdit(result.right) || this.closed || this.failed) {
            return 'Editing is paused.';
        }
        return this.write(result.right, proposal.id, canEdit);
    }
    private async write(world: FjordWorld, author: string, canEdit?: (world: FjordWorld) => boolean) {
        if (hasSoloDesign(world)) {
            return soloDesignNotice;
        }
        const data = await packWorld(world);
        if (data.length > transferLimit) {
            return 'Too large for a room. Simplify your drawing or export it.';
        }
        const revision = (this.current?.revision ?? 0) + 1;
        if (this.closed || this.failed || canEdit && !canEdit(world)) {
            return 'Editing is paused.';
        }
        const digest = await revisionDigest({ epoch: this.epoch, revision, author, data });
        const entry = { revision, world, author };
        let result;
        try {
            const split = data.length > packetLimit ? await splitTransfer(data) : undefined;
            if (split) {
                const issue = await this.writeChunks(split.chunks, entry, canEdit);
                if (issue) {
                    return issue;
                }
            }
            if (canEdit && !canEdit(world)) {
                return 'Editing is paused.';
            }
            result = await this.document.applyLocal({
                kind: 'batch',
                operations: [{
                    kind: 'map.set',
                    path: [],
                    key: 'head',
                    value: {
                        revision,
                        author,
                        data: split ? '' : data,
                        epoch: this.epoch,
                        ...(split ? { manifest: { ...split.manifest } } : {})
                    }
                }]
            });
        }
        catch {
            // The platform can throw after applying the edit. Reusing its revision would fork the room.
            return this.stopPublishing();
        }
        if (result.left) {
            return 'The room refused this edit. Reduce the drawing size.';
        }
        // An admitted WebSocket update can remain pending after delivery. A rejected parent
        // prevents peers applying later revisions, so the host must stop editing on refusal.
        if (this.failed || this.document.health().lastLiveSendStatus !== 'sent') {
            return this.stopPublishing();
        }
        this.fingerprint = digest;
        this.accept(entry);
    }

    private async writeChunks(chunks: readonly string[], entry: Revision, canEdit?: (world: FjordWorld) => boolean) {
        for (const [index, value] of chunks.entries()) {
            if (canEdit && !canEdit(entry.world)) {
                return 'Editing is paused.';
            }
            const chunk = await this.document.applyLocal({
                kind: 'batch',
                operations: [{
                    kind: 'map.set',
                    path: [],
                    key: 'chunk' + ((entry.revision % 2) * 128 + index),
                    value
                }]
            });
            if (chunk.left || this.failed || this.document.health().lastLiveSendStatus !== 'sent') {
                return this.stopPublishing();
            }
        }
    }

    private stopPublishing() {
        this.interrupted = true;
        return 'The drawing could not be shared. Leave and rejoin the room.';
    }

    onTurn(change: () => void) {
        return this.queue.run('edits', change);
    }
    async close() {
        this.closed = true;
        this.stop?.();
        for (const expected of this.waiting) {
            expected.ready.resolve();
        }
        await this.queue.whenIdle('edits');
        await this.document.close();
    }
}
