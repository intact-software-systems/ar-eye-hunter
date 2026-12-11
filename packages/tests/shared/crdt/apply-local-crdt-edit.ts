import type {
    RallarCrdtDocument,
    RallarCrdtJsonValue,
    RallarCrdtOperationBatch,
    RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';

/** A local edit made as the browser document makes one, minus its measurement: build the update, then apply it. */
export function applyLocalCrdtEdit<TValue extends RallarCrdtJsonValue, TPayload extends RallarCrdtOperationBatch>(
    document: RallarCrdtDocument<TValue, TPayload>,
    payload: TPayload
): RallarCrdtUpdateEnvelope<TPayload> {
    const update = document.createLocalUpdate(payload);
    document.applyLocalUpdate(update);
    return update;
}
