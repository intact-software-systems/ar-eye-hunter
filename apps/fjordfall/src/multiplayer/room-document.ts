import type { RallarCrdtDocument } from '@shared-web/browser/rallar-crdt.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import type { FjordWorld } from '../world/fjord-world.ts';
import { hasSoloDesign, soloDesignNotice } from '../world/solo-design.ts';
import { BoardUpdates } from './publication/board-updates.ts';
import { publishBoard } from './publication/publish-board.ts';
import { isNewHead, readBoard } from './publication/read-board.ts';
import { RevisionHistory } from './publication/revision-history.ts';
import { revisionDigest, type Manifest } from './publication/transfer.ts';
import { longestOpeningMs, missingDrawing, waitForHistory } from './publication/wait-for-history.ts';
import { packWorld, transferLimit } from './publication/world-packet.ts';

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

export type Board =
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

export interface ArrivedDrawing {
    readonly updates: number;
    /** The parts its latest version came in. */
    readonly parts: number;
}

interface ExpectedHead {
    readonly revision: number;
    readonly ready: PromiseWithResolvers<void>;
}

export class RoomDocument {
    private readonly timers = createDefaultElapsedTimers();
    private readonly waiting = new Set<ExpectedHead>();
    private interrupted = false;
    /** Fences a revision that arrives after its catch-up failed. The next catch-up lifts it. */
    private missedRevision = false;
    private readonly revisions = new RevisionHistory();

    private readonly queue = new KeyedSerialRuns<string>();
    private readonly document: RallarCrdtDocument<Board>;
    readonly updates: BoardUpdates;
    private readonly epoch: number;
    private advertised?: { revision: number; digest: string; restoredAt: number; };
    get lastRestore() {
        return this.revisions.restoredAt;
    }
    private pending?: Board;
    private reading = false;
    private latestParts = 1;
    private fingerprint = '';
    get digest() {
        return this.fingerprint;
    }

    private readonly receive: (entry: Revision, restored: boolean) => void;
    private stop: (() => void) | undefined;
    private closed = false;
    private constructor(
        document: RallarCrdtDocument<Board>,
        roomRef: GroupRef,
        epoch: number,
        receive: (entry: Revision, restored: boolean) => void
    ) {
        this.document = document;
        this.updates = new BoardUpdates(document, roomRef, this.timers, () => this.ended);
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
        return new RoomDocument(doc, roomRef, epoch, receive);
    }
    get head() {
        return this.revisions.current;
    }
    get versions() {
        return this.revisions.versions;
    }
    /** What has reached this page of the shared drawing, shown or not. */
    get arrived(): ArrivedDrawing {
        return { updates: this.document.health().seenUpdateCount, parts: this.latestParts };
    }
    restore(revision: number, expected: number, unavailable: () => string | undefined) {
        return this.queue.run('edits', async () => {
            const issue = unavailable();
            if (issue) {
                return issue;
            }
            if (this.revisions.current?.revision !== expected) {
                return 'The room changed. Preview the version again.';
            }
            const world = this.revisions.get(revision);
            if (!world || revision >= expected) {
                return 'That version expired or is already current.';
            }
            return this.write(world, 'restore', () => !unavailable());
        });
    }
    unchangedSince(object: string, base: number) {
        return this.revisions.unchangedSince(object, base);
    }

    get failed() {
        return this.interrupted || this.missedRevision || this.updates.gaveUp ||
            this.document.failedPendingUpdates().some((failure) => !failure.retryable);
    }

    private get ended() {
        return this.closed || this.failed;
    }

    follow() {
        return this.sync(1);
    }

    async sync(revision: number) {
        const expected = { revision, ready: Promise.withResolvers<void>() };
        this.waiting.add(expected);
        this.missedRevision = false;
        try {
            await waitForHistory(this.document, this.timers, this.catchUp(expected));
            if (this.ended) {
                throw new Error(missingDrawing);
            }
        }
        catch (error) {
            this.missedRevision = true;
            throw error;
        }
        finally {
            this.waiting.delete(expected);
        }
    }

    private async catchUp(expected: ExpectedHead) {
        const result = await this.document.sync({ reason: 'fjordfall-catch-up' });
        if (result.status !== 'synced' || this.ended) {
            throw new Error('Room sync failed. Leave and rejoin the room.');
        }
        // The sync request can finish before the reply. Subscription also delivers the current snapshot.
        this.stop ??= this.document.subscribe((snapshot) => this.read(snapshot.value));
        if ((this.revisions.current?.revision ?? 0) < expected.revision) {
            await expected.ready.promise;
        }
    }

    // Room members can write to the shared map. Only a matching director heartbeat authorizes a head.
    async confirm(revision: number, digest: string, restoredAt = 0) {
        if (
            restoredAt > revision || revision <= (this.revisions.current?.revision ?? 0) ||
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
        if (this.ended) {
            return;
        }
        const head = board?.head;
        if (!isNewHead(head, this.epoch, this.revisions.current?.revision ?? 0)) {
            return;
        }
        this.pending = board;
        this.latestParts = head.manifest?.count ?? 1;
        // Heartbeats go on naming a large version while it is being opened. One of them starts what is skipped here.
        if (head.revision !== this.advertised?.revision || this.reading) {
            return;
        }
        this.reading = true;
        const decoded = await readBoard(board, head, () => this.advertised?.digest).finally(() => this.reading = false);
        if (
            decoded && head.revision > (this.revisions.current?.revision ?? 0) &&
            decoded.digest === this.advertised?.digest
        ) {
            const { world, digest } = decoded;
            this.fingerprint = digest;

            if (this.pending === board) {
                this.pending = undefined;
            }
            this.accept({ revision: head.revision, world, author: head.author });
        }
    }
    private accept(entry: Revision) {
        if (this.ended) {
            return;
        }
        const restore = entry.author === 'restore' ? entry.revision : this.advertised?.restoredAt ?? 0;
        const replaced = this.revisions.accept(entry, restore);

        this.receive(entry, replaced);
        for (const expected of this.waiting) {
            if (entry.revision >= expected.revision) {
                expected.ready.resolve();
            }
        }
    }
    /** Shares the first drawing. A connection that does not come back meanwhile must not hold the player up. */
    async seed(world: FjordWorld) {
        const cancelStop = this.timers.schedule(() => void this.stopPublishing(), longestOpeningMs);
        try {
            return await this.write(world, 'seed');
        }
        finally {
            cancelStop();
        }
    }
    propose(proposal: Proposal, canEdit: (world: FjordWorld) => boolean) {
        return this.queue.run('edits', () => this.applyProposal(proposal, canEdit));
    }

    private async applyProposal(proposal: Proposal, canEdit: (world: FjordWorld) => boolean) {
        const merged = await this.revisions.merge(proposal);
        if (typeof merged === 'string' || !merged) {
            return merged;
        }
        if (!canEdit(merged) || this.ended) {
            return 'Editing is paused.';
        }
        return this.write(merged, proposal.id, canEdit);
    }
    private async write(world: FjordWorld, author: string, canEdit?: (world: FjordWorld) => boolean) {
        if (hasSoloDesign(world)) {
            return soloDesignNotice;
        }
        const data = await packWorld(world);
        if (data.length > transferLimit) {
            return 'Too large for a room. Simplify your drawing or export it.';
        }
        const revision = (this.revisions.current?.revision ?? 0) + 1;
        if (this.ended || canEdit && !canEdit(world)) {
            return 'Editing is paused.';
        }
        const digest = await revisionDigest({ epoch: this.epoch, revision, author, data });
        const entry = { revision, world, author };
        const issue = await publishBoard({
            updates: this.updates,
            epoch: this.epoch,
            entry,
            data,
            canEdit,
            failed: () => this.failed,
            stopPublishing: () => this.stopPublishing()
        });
        if (issue) {
            return issue;
        }

        this.fingerprint = digest;
        this.accept(entry);
    }

    stopPublishing() {
        this.interrupted = true;
        return 'The drawing could not be shared. Leave and rejoin the room.';
    }

    /** An edit is being published or waits for its turn. */
    get busy() {
        return this.queue.getPendingCount('edits') > 0;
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
