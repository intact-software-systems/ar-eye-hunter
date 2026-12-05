import { describe, expect, it } from 'vitest';

import {
    createRallarCrdtDocument,
    rallarCrdtBatch,
    type RallarCrdtDocument,
    type RallarCrdtDocumentRef,
    type RallarCrdtOperationBatch
} from '@shared/crdt/mod.ts';

interface TitleDocument {
    readonly title?: string;
    readonly summary?: string;
}

const DOCUMENT_REF: RallarCrdtDocumentRef = {
    applicationId: 'rallar-test',
    workspaceId: 'main',
    scope: 'app',
    documentType: 'notes',
    documentId: 'notes-1'
};

/**
 * A local update is built apart from applying it, so the browser can measure it first: the build changes nothing in
 * the document, and applying what it built advances the document and its clock as a local edit always has.
 */
describe('a local CRDT update built before it is applied', () => {
    it('changes nothing in the document until it is applied', () => {
        const document = createTitleDocument('replica-a');
        const before = toDocumentState(document);

        const built = document.createLocalUpdate(toTitleEdit('draft'));

        expect(built).toMatchObject({ replicaId: 'replica-a', lamport: 1, parents: [], payload: toTitleEdit('draft') });
        expect(toDocumentState(document)).toEqual(before);
        // A second build from the same state names the same place in history.
        expect(document.createLocalUpdate(toSummaryEdit('short'))).toMatchObject({ lamport: 1, parents: [] });
    });

    it('applied, it advances the document and its clock as a local edit does, and the next build names it as a parent', () => {
        const document = createTitleDocument('replica-a');
        const first = document.createLocalUpdate(toTitleEdit('draft'));

        document.applyLocalUpdate(first);

        expect(document.read()).toEqual({ title: 'draft' });
        expect(document.snapshot().updateClock).toEqual({ maxLamport: 1, replicaClocks: { 'replica-a': 1 } });
        const second = document.createLocalUpdate(toSummaryEdit('short'));
        expect(second).toMatchObject({
            lamport: 2,
            parents: [first.updateId],
            causalFrontier: { frontierUpdateIds: [first.updateId], replicaClocks: { 'replica-a': 2 } }
        });
    });

    it('an update built and never applied leaves no trace: the next build takes its lamport and names no parent', () => {
        const document = createTitleDocument('replica-a');
        const dropped = document.createLocalUpdate(toTitleEdit('x'.repeat(64)));

        const kept = document.createLocalUpdate(toSummaryEdit('short'));
        document.applyLocalUpdate(kept);

        expect(kept.lamport).toBe(dropped.lamport);
        expect(kept.parents).toEqual([]);
        expect(document.seenUpdateIds()).toEqual(new Set([kept.updateId]));
        expect(document.read()).toEqual({ summary: 'short' });
    });

    it('a peer\'s update advances the clock\'s Lamport value but not this replica\'s own entry', () => {
        const peer = createTitleDocument('replica-b');
        const document = createTitleDocument('replica-a');
        const peerUpdate = peer.applyLocal(toTitleEdit('theirs'));

        document.apply(peerUpdate);

        expect(document.snapshot().updateClock).toEqual({ maxLamport: 1, replicaClocks: { 'replica-a': 0 } });
        expect(document.createLocalUpdate(toSummaryEdit('mine'))).toMatchObject({
            lamport: 2,
            parents: [peerUpdate.updateId],
            causalFrontier: { replicaClocks: { 'replica-a': 2 } }
        });
    });

    it('applyLocal builds and applies in one step', () => {
        const document = createTitleDocument('replica-a');

        const update = document.applyLocal(toTitleEdit('draft'));

        expect(update).toMatchObject({ lamport: 1, parents: [] });
        expect(document.read()).toEqual({ title: 'draft' });
        expect(document.snapshot().updateClock).toEqual({ maxLamport: 1, replicaClocks: { 'replica-a': 1 } });
    });
});

function createTitleDocument(replicaId: string): RallarCrdtDocument<TitleDocument> {
    let nextId = 0;
    return createRallarCrdtDocument<TitleDocument>({
        ref: DOCUMENT_REF,
        replicaId,
        now: () => 1_000,
        createUpdateId: () => `${replicaId}-update-${++nextId}`
    });
}

/** Everything a build could change: the value, the clock, the seen and blocked updates. */
function toDocumentState(document: RallarCrdtDocument<TitleDocument>) {
    const { value, updateClock, includedUpdateIds, maxLamport } = document.snapshot();
    return { value, updateClock, includedUpdateIds, maxLamport, dependencies: document.dependencyState() };
}

function toTitleEdit(title: string): RallarCrdtOperationBatch {
    return rallarCrdtBatch([{ kind: 'register.set', path: ['title'], policy: 'lww', value: title }]);
}

function toSummaryEdit(summary: string): RallarCrdtOperationBatch {
    return rallarCrdtBatch([{ kind: 'register.set', path: ['summary'], policy: 'lww', value: summary }]);
}
