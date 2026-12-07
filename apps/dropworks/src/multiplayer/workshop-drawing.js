import { emptyDrawing } from '../drawing/drawing-model.ts';
import { roomGuestDocumentId } from '@shared/crdt/room-guest-document.ts';
import { readDrawingPage } from './drawing-history.js';
import { WorkshopContributions } from './workshop-contributions.js';
import { crdtCatchUpHttpApi } from '@shared-web/browser/crdt/crdt-catch-up-http-api.ts';
import { applyBoardEvent, applyCommittedDrawingRecord, BOARD_TYPE, CONTRIBUTION_TYPE, drawingEvent, DRAWING_UPDATE_BYTES } from './workshop-record.ts';
import { toRallarCrdtDocumentKey } from '@shared/crdt/mod.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';

// Physics and Ready consume only the append log. A CRDT snapshot can also contain
// edits this device has drawn locally while the server is still deciding on them.
export class WorkshopDrawing {
    state = emptyDrawing();
    lastDirectorEpoch = 0;
    #reads = new SingleFlight();
    #waiting = new Map();
    #lifetime = new AbortController();
    #unsubscribe;
    #removeAbort;

    constructor(document, catchUp, onChange, seat, director) {
        this.document = document;
        this.catchUp = catchUp;
        this.onChange = onChange;
        this.seat = seat;
        this.director = director;
        this.documentKey = toRallarCrdtDocumentKey(document.ref);
    }

    static async open({ rallar, roomRef, attempt, seat, director, signal, onChange }) {
        signal.throwIfAborted();
        const open = (type, documentId) => rallar.crdt.open(type, {
            scope: { kind: 'room', roomRef }, documentId, transport: 'ws', persist: false, tabSync: false,
            policies: [{ documentType: type, rollout: 'production', quota: { maxUpdateBytes: DRAWING_UPDATE_BYTES },
                flags: { peerCatchUp: false } }], initialValue: { events: {} }
        });
        const document = await open(BOARD_TYPE, roomGuestDocumentId(attempt));
        const drawing = new WorkshopDrawing(document, crdtCatchUpHttpApi.catchUpDocument, onChange, seat, director);
        try {
            const contribution = await open(CONTRIBUTION_TYPE, roomGuestDocumentId(attempt, seat.principalId));
            drawing.contributions = new WorkshopContributions(contribution, attempt, drawing.#lifetime.signal);
            signal.throwIfAborted();
            const abort = () => { void drawing.close(); };
            signal.addEventListener('abort', abort, { once: true });
            drawing.#removeAbort = () => signal.removeEventListener('abort', abort);
            // Notifications wake a durable read. A missed hint is repaired by the room
            // heartbeat or by the next edit; failures surface on the awaited refresh.
            drawing.#unsubscribe = document.subscribe(() => { void drawing.refresh().catch(() => {}); });
            await drawing.refresh();
            return drawing;
        } catch (error) {
            await drawing.close();
            throw error;
        }
    }

    async refresh(minimumSequence = 0) {
        const joiningEarlierRead = this.#reads.isInFlight(this.documentKey);
        const latest = await this.#reads.run(this.documentKey, () => this.#readPages());
        // A room acknowledgement can arrive while HTTP is returning a snapshot
        // from before that append. Start one fresh read in that specific case.
        if (joiningEarlierRead && latest.sequence < minimumSequence) {
            return this.#reads.run(this.documentKey, () => this.#readPages());
        }
        return latest;
    }

    async #readPages() {
        const signal = this.#lifetime.signal;
        let more;
        do {
            signal.throwIfAborted();
            const page = await readDrawingPage(this.document.ref, this.state.sequence, signal, this.catchUp);
            signal.throwIfAborted();
            let state = this.state;
            let lastEpoch = this.lastDirectorEpoch;
            for (const record of page.records) {
                const next = applyCommittedDrawingRecord(state, record);
                const epoch = record.update.expectedDirectorEpoch;
                const currentWriter = epoch === this.director.epoch;

                if (!next || String(next.attempt) !== this.document.ref.documentId ||
                    !Number.isSafeInteger(epoch) || epoch < 1 || epoch < lastEpoch || epoch > this.director.epoch ||
                    (currentWriter && (record.append.principalId !== this.director.principalId || record.append.sessionId !== this.director.sessionId)) ||
                    toRallarCrdtDocumentKey(record.document) !== this.documentKey ||
                    toRallarCrdtDocumentKey(record.update.document) !== this.documentKey) {
                    throw new Error('Incomplete or invalid drawing history.');
                }
                state = next;
                lastEpoch = epoch;
            }
            this.state = state;
            this.lastDirectorEpoch = lastEpoch;
            for (const record of page.records) {
                const waiter = this.#waiting.get(drawingEvent(record.update).key);
                if (waiter) waiter.acceptedId = record.update.updateId;
            }
            if (page.records.length) this.onChange(this.state);
            more = page.hasMore;
        } while (more);
        return this.state;
    }

    async edit(event) {
        const signal = this.#lifetime.signal;
        signal.throwIfAborted();
        if (this.seat.principalId !== this.director.principalId || this.seat.sessionId !== this.director.sessionId || !applyBoardEvent(this.state, event, this.seat)) {
            throw new Error('This drawing edit is no longer available.');
        }
        const key = crypto.randomUUID();
        const waiter = {};
        this.#waiting.set(key, waiter);
        try {
            const result = await this.document.applyLocal({
                kind: 'batch',
                operations: [{ kind: 'map.set', path: ['events'], key, value: event }]
            }, { expectedDirectorEpoch: this.director.epoch });
            if (result.left) throw new Error('This edit exceeds the drawing message size limit.');
            const updateId = result.right.updateId;
            const deadline = performance.now() + 15000;
            for (;;) {
                await this.refresh();
                if (waiter.acceptedId === updateId) return this.state;
                const refusal = this.document.failedPendingUpdates().find(entry => entry.update.updateId === updateId);
                if (refusal) throw new Error(refusal.reason);
                if (performance.now() >= deadline) throw new Error('The workshop has not confirmed this edit. Reconnecting to the board…');
                await sleepWithAbortReason(150, signal, aborted => aborted.reason);
            }
        } finally {
            this.#waiting.delete(key);
        }
    }

    async close() {
        if (this.#lifetime.signal.aborted) return;
        this.#lifetime.abort();
        this.#removeAbort?.();
        this.#unsubscribe?.();
        await Promise.all([this.document.close(), this.contributions?.document.close()]);
    }
}
