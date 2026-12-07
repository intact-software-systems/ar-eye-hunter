import { roomGuestDocumentId } from '@shared/crdt/room-guest-document.ts';
import { toRallarCrdtDocumentKey } from '@shared/crdt/mod.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';
import { readDrawingPage } from './drawing-history.js';
import { applyBoardEvent, CONTRIBUTION_TYPE, drawingEvent } from './workshop-record.ts';

export function acceptedContribution(board, record, reference, seat, directorEpoch) {
    const append = record.append;
    const key = toRallarCrdtDocumentKey(reference);
    if (reference.documentType !== CONTRIBUTION_TYPE ||
        reference.documentId !== roomGuestDocumentId(board.attempt, seat.principalId) ||
        key !== toRallarCrdtDocumentKey(record.document) || key !== toRallarCrdtDocumentKey(record.update.document) ||
        append.principalId !== seat.principalId || append.sessionId !== seat.sessionId) return null;
    const event = drawingEvent(record.update);
    if (!event || event.value.directorEpoch !== directorEpoch) return null;
    const { directorEpoch: _epoch, ...intent } = event.value;
    const accepted = { kind: 'accepted', event: intent,
        source: { principalId: append.principalId, sessionId: append.sessionId,
            sequence: append.appendSequence, updateId: record.update.updateId } };
    return applyBoardEvent(board, accepted, seat) ? accepted : null;
}

/** A phone writes its own history. Only the director copies validated evidence to the board. */
export class WorkshopContributions {
    constructor(document, attempt, signal, readPage = readDrawingPage) {
        this.readPage = readPage;
        this.document = document;
        this.attempt = attempt;
        this.signal = signal;
        this.lastWritten = 0;
    }

    async write(event) {
        const result = await this.document.applyLocal({ kind: 'batch',
            operations: [{ kind: 'map.set', path: ['events'], key: crypto.randomUUID(), value: event }] });
        if (result.left) throw new Error('This edit exceeds the drawing message size limit.');
        const updateId = result.right.updateId;
        const deadline = performance.now() + 15000;
        let after = this.lastWritten;
        while (performance.now() < deadline) {
            const page = await this.readPage(this.document.ref, after, this.signal);
            for (const record of page.records) {
                after = record.append.appendSequence;
                if (record.update.updateId === updateId) {
                    this.lastWritten = Math.max(after, this.lastWritten);
                    return { sequence: after, updateId };
                }
            }
            const refusal = this.document.failedPendingUpdates().find(entry => entry.update.updateId === updateId);
            if (refusal) throw new Error(refusal.reason);
            if (!page.hasMore) await sleepWithAbortReason(120, this.signal, aborted => aborted.reason);
        }
        throw new Error('The workshop has not confirmed this contribution.');
    }

    async accept(board, seat, requested) {
        const reference = { ...this.document.ref, documentId: roomGuestDocumentId(this.attempt, seat.principalId) };
        const prior = board.state.contributions.find(value => value.principalId === seat.principalId);
        let after = prior?.sequence ?? 0;
        if (requested && (!Number.isSafeInteger(requested.sequence) || requested.sequence <= after || !requested.updateId)) return;
        if (requested) after = requested.sequence - 1;
        for (;;) {
            const page = await this.readPage(reference, after, this.signal);
            for (const record of page.records) {
                if (record.append.appendSequence !== ++after) throw new Error('Incomplete contribution history.');
                if (requested && (after !== requested.sequence || requested.updateId !== record.update.updateId)) return;
                const accepted = acceptedContribution(board.state, record, reference, seat, board.director.epoch);
                if (accepted) await board.edit(accepted);
                if (requested) return;
            }
            if (!page.hasMore) return;
        }
    }
}
