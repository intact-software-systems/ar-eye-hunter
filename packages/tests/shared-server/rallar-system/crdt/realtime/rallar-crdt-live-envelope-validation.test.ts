import { expect, expectTypeOf, it } from 'vitest';

import { RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES } from '@shared-server/rallar-system/crdt/realtime/rallar-crdt-server-contracts.ts';
import {
    validateRallarCrdtServerLiveEnvelope,
    type ValidateRallarCrdtServerLiveEnvelopeInput
} from '@shared-server/rallar-system/crdt/realtime/validate-rallar-crdt-server-live-envelope.ts';
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import {
    RALLAR_CRDT_OPERATION_VERSION,
    RALLAR_CRDT_PROTOCOL_VERSION,
    rallarCrdtBatch,
    type RallarCrdtUpdateEnvelope,
    type RallarCrdtValidationResult
} from '@shared/crdt/mod.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';

it('validates live envelopes through one named-input boundary', () => {
    expectTypeOf(validateRallarCrdtServerLiveEnvelope).toEqualTypeOf<(input: ValidateRallarCrdtServerLiveEnvelopeInput) => RallarCrdtValidationResult>();
    expectTypeOf<ValidateRallarCrdtServerLiveEnvelopeInput['value']>().toEqualTypeOf<JsonWireValue>();

    const result = validateRallarCrdtServerLiveEnvelope({
        kind: 'sync-request',
        topicScope: 'app',
        value: null,
        context: { topicId: 'app.crdt', typeId: 'app.crdt.sync.request' },
        options: {}
    });

    expect(result.valid).toBe(false);
});

it.each([
    { size: 'of the update limit', storedBytes: RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES, codes: [] },
    { size: 'a byte over the update limit', storedBytes: RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES + 1, codes: ['update-too-large'] }
])('measures a whole update as it is stored: $size', ({ storedBytes, codes }) => {
    const update = toUpdateStoredIn(storedBytes);

    const result = validateRallarCrdtServerLiveEnvelope({
        kind: 'update',
        topicScope: 'app',
        value: JSON.parse(JSON.stringify(update)) as JsonWireValue,
        context: { topicId: 'app.crdt', typeId: 'rallar.crdt.update.v1' },
        options: { allowAppDocuments: true, mutationIngress: { enqueueUpdate: async () => {} } }
    });

    expect(computeUtf8ByteLength(JSON.stringify(update))).toBe(storedBytes);
    expect(result.issues.map((issue) => issue.code)).toEqual(codes);
});

function toUpdateStoredIn(storedBytes: number): RallarCrdtUpdateEnvelope {
    const toUpdate = (value: string): RallarCrdtUpdateEnvelope => ({
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document: { applicationId: 'app-1', workspaceId: 'main', scope: 'app', documentType: 'checklist', documentId: 'doc-1' },
        updateId: 'update-1',
        replicaId: 'replica-1',
        lamport: 1,
        parents: [],
        schemaVersion: 1,
        operationVersion: RALLAR_CRDT_OPERATION_VERSION,
        createdAtEpochMs: 1_000,
        payload: rallarCrdtBatch([{ kind: 'map.set', path: [], key: 'title', value }])
    });
    return toUpdate('x'.repeat(storedBytes - computeUtf8ByteLength(JSON.stringify(toUpdate('')))));
}
