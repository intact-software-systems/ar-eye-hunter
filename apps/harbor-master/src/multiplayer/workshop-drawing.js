import { crdtCatchUpHttpApi } from '@shared-web/browser/crdt/crdt-catch-up-http-api.ts';
import { applyCommittedDrawingRecord, drawingEvent, DRAWING_UPDATE_BYTES, DROPWORKS_DRAWING_TYPE, emptyDrawing } from '@shared/crdt/dropworks-drawing.ts';
import { RALLAR_CRDT_PROTOCOL_VERSION, toRallarCrdtDocumentKey } from '@shared/crdt/mod.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';

// Physics and Ready consume only the append log. A CRDT snapshot can also contain
// edits this device has drawn locally while the server is still deciding on them.
export class WorkshopDrawing {
    state = emptyDrawing();
    #reads = new SingleFlight();
    #waiting = new Map();
    #lifetime = new AbortController();
    #unsubscribe;
    #removeAbort;

    constructor(document, catchUp, onChange) {
        this.document = document;
        this.catchUp = catchUp;
        this.onChange = onChange;
        this.documentKey = toRallarCrdtDocumentKey(document.ref);
    }

    static async open({ rallar, roomRef, attempt, signal, onChange }) {
        signal.throwIfAborted();
        const document = await rallar.crdt.open(DROPWORKS_DRAWING_TYPE, {
            scope: { kind: 'room', roomRef },
            documentId: roomRef.groupId + '.' + attempt,
            transport: 'ws',
            persist: false,
            tabSync: false,
            policies: [{ documentType: DROPWORKS_DRAWING_TYPE, rollout: 'production', quota: { maxUpdateBytes: DRAWING_UPDATE_BYTES }, flags: { peerCatchUp: false } }],
            initialValue: { events: {} }
        });
        const drawing = new WorkshopDrawing(document, crdtCatchUpHttpApi.catchUpDocument, onChange);
        try {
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
            const response = await this.catchUp({
                protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
                document: this.document.ref,
                requestId: crypto.randomUUID(),
                replicaId: this.documentKey,
                createdAtEpochMs: Date.now(),
                afterSequence: this.state.sequence,
                maxUpdateCount: 100,
                includeSnapshot: false
            }, { signal });
            signal.throwIfAborted();
            const { page } = response;
            if (toRallarCrdtDocumentKey(response.document) !== this.documentKey || (page.hasMore && !page.records.length)) {
                throw new Error('Invalid drawing history page.');
            }
            let state = this.state;
            for (const record of page.records) {
                const next = applyCommittedDrawingRecord(state, record);
                if (!next || toRallarCrdtDocumentKey(record.update.document) !== this.documentKey) {
                    throw new Error('Incomplete or invalid drawing history.');
                }
                state = next;
            }
            this.state = state;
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
        const key = crypto.randomUUID();
        const waiter = {};
        this.#waiting.set(key, waiter);
        try {
            const result = await this.document.applyLocal({
                kind: 'batch',
                operations: [{ kind: 'map.set', path: ['events'], key, value: event }]
            });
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
        await this.document.close();
    }
}
