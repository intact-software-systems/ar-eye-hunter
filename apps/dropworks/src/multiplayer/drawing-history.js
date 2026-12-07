import { RALLAR_CRDT_PROTOCOL_VERSION, toRallarCrdtDocumentKey } from '@shared/crdt/mod.ts';
import { crdtCatchUpHttpApi } from '@shared-web/browser/crdt/crdt-catch-up-http-api.ts';

export async function readDrawingPage(document, afterSequence, signal, catchUp = crdtCatchUpHttpApi.catchUpDocument) {
    const key = toRallarCrdtDocumentKey(document);
    const response = await catchUp({ protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document, requestId: crypto.randomUUID(), replicaId: key, createdAtEpochMs: Date.now(),
        afterSequence, maxUpdateCount: 100, includeSnapshot: false }, { signal });
    if (toRallarCrdtDocumentKey(response.document) !== key || (response.page.hasMore && !response.page.records.length)) {
        throw new Error('Invalid drawing history page.');
    }
    return response.page;
}
