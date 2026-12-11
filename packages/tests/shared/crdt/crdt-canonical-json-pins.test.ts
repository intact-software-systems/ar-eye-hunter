import { describe, expect, it } from 'vitest';

import {
    byteLengthOfRallarCrdtJson,
    canonicalRallarCrdtDocumentRef,
    canonicalRallarCrdtJson,
    createRallarCrdtBackupBundle,
    createRallarCrdtDocument,
    encryptRallarCrdtSnapshotEnvelope,
    encryptRallarCrdtUpdateEnvelope,
    hashRallarCrdtJson,
    hashRallarCrdtJsonSha256,
    hashRallarCrdtSnapshotEnvelope,
    hashRallarCrdtUpdateEnvelope,
    RALLAR_CRDT_OPERATION_VERSION,
    RALLAR_CRDT_PROTOCOL_VERSION,
    rallarCrdtBatch,
    toRallarCrdtDocumentKey,
    type RallarCrdtDocumentRef,
    type RallarCrdtJsonValue,
    type RallarCrdtSnapshotEnvelope,
    type RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';

import { applyLocalCrdtEdit } from './apply-local-crdt-edit.ts';

// Every expected string below was produced by origin/main 2bce325bb6, before the JSON decoder
// redesign; a changed pin means a changed hash or canonical form, which is a wire break.

const roomDocumentRef: RallarCrdtDocumentRef = {
    applicationId: 'rallar-test',
    workspaceId: 'main',
    scope: 'room',
    documentType: 'checklist',
    documentId: 'room-1',
    roomRef: { applicationId: 'rallar-test', workspaceId: 'main', groupId: 'room-1' }
};

const appDocumentRef: RallarCrdtDocumentRef = {
    applicationId: 'rallar-test',
    scope: 'app',
    documentType: 'settings',
    documentId: 'global'
};

const orderedVector = { b: 2, a: { d: true, c: null } };

const textVector: RallarCrdtJsonValue = {
    é: 'ünïcødé 🚀',
    'quote"': 'line\nbreak\ttab',
    numbers: [0, -0, 1.5, -2, 1e21, 0.1, 123456789012],
    empty: { list: [], record: {} },
    nested: [[['deep']], { z: false, y: null }]
};

const updateEnvelope: RallarCrdtUpdateEnvelope = {
    protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
    document: roomDocumentRef,
    updateId: 'update-1',
    replicaId: 'replica-a',
    actorId: 'actor-a',
    lamport: 3,
    parents: ['update-0'],
    schemaVersion: 1,
    operationVersion: RALLAR_CRDT_OPERATION_VERSION,
    createdAtEpochMs: 1_000,
    causalFrontier: { frontierUpdateIds: ['update-0'], replicaClocks: { 'replica-a': 2 } },
    payload: rallarCrdtBatch([
        { kind: 'register.set', path: ['title'], policy: 'lww', value: 'Original' },
        { kind: 'map.set', path: ['tags'], key: 'colour', value: { hex: '#fff', names: ['white'] } },
        { kind: 'counter.add', path: ['votes'], delta: 2 }
    ], { operationGroupId: 'group-1' })
};

const sparseUpdateEnvelope: RallarCrdtUpdateEnvelope = {
    protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
    document: appDocumentRef,
    updateId: 'update-2',
    replicaId: 'replica-b',
    lamport: 1,
    parents: [],
    schemaVersion: 1,
    operationVersion: RALLAR_CRDT_OPERATION_VERSION,
    createdAtEpochMs: 2_000,
    payload: rallarCrdtBatch([])
};

const snapshotEnvelope: RallarCrdtSnapshotEnvelope<RallarCrdtJsonValue> = {
    protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
    document: roomDocumentRef,
    snapshotId: 'snapshot-1',
    schemaVersion: 1,
    createdAtEpochMs: 5_000,
    maxLamport: 3,
    includedUpdateIds: ['update-0', 'update-1'],
    updateClock: { maxLamport: 3, replicaClocks: { 'replica-a': 3 } },
    value: { title: 'Original', votes: 2 },
    metadata: { createdByReplicaId: 'replica-a', updateCount: 2, reason: 'pin' }
};

describe('CRDT canonical JSON and hash pins', () => {
    it('keeps the canonical form and every hash of plain JSON values', () => {
        expect(canonicalRallarCrdtJson(orderedVector)).toBe('{"a":{"c":null,"d":true},"b":2}');
        expect(hashRallarCrdtJson(orderedVector)).toMatchInlineSnapshot(`"crdt-fnv1a32:9cc8a844"`);
        expect(canonicalRallarCrdtJson(textVector)).toMatchInlineSnapshot(
            `"{"é":"ünïcødé 🚀","empty":{"list":[],"record":{}},"nested":[[["deep"]],{"y":null,"z":false}],"numbers":[0,0,1.5,-2,1e+21,0.1,123456789012],"quote\\"":"line\\nbreak\\ttab"}"`
        );
        expect(hashRallarCrdtJson(textVector)).toMatchInlineSnapshot(`"crdt-fnv1a32:e6b67b51"`);
        expect(byteLengthOfRallarCrdtJson(textVector)).toMatchInlineSnapshot(`175`);
        expect(hashRallarCrdtJson(['title'])).toMatchInlineSnapshot(`"crdt-fnv1a32:a98ce4db"`);
        expect(hashRallarCrdtJson('plain')).toMatchInlineSnapshot(`"crdt-fnv1a32:b17f217f"`);
        expect(hashRallarCrdtJson(null)).toMatchInlineSnapshot(`"crdt-fnv1a32:77074ba4"`);
    });

    it('keeps the SHA-256 hash of plain JSON values', async () => {
        expect(await hashRallarCrdtJsonSha256(orderedVector)).toMatchInlineSnapshot(
            `"crdt-sha256:53a7386464926d88924478cc8537bacb8ec836469d2f41f60f86d7b226a9f4c8"`
        );
        expect(await hashRallarCrdtJsonSha256(textVector)).toMatchInlineSnapshot(
            `"crdt-sha256:6e3a4b8d0783cd0cea02c54c356456fb408f7c54e863944b72fef1a0f3590eff"`
        );
    });

    it('keeps envelope hashes, including envelopes without their optional fields', () => {
        expect(hashRallarCrdtUpdateEnvelope(updateEnvelope)).toMatchInlineSnapshot(`"crdt-fnv1a32:c9b9ea1b"`);
        expect(hashRallarCrdtUpdateEnvelope({ ...updateEnvelope, hash: 'ignored' })).toMatchInlineSnapshot(`"crdt-fnv1a32:c9b9ea1b"`);
        expect(hashRallarCrdtUpdateEnvelope(sparseUpdateEnvelope)).toMatchInlineSnapshot(`"crdt-fnv1a32:683bce78"`);
        expect(hashRallarCrdtUpdateEnvelope({ ...sparseUpdateEnvelope, actorId: undefined })).toMatchInlineSnapshot(`"crdt-fnv1a32:683bce78"`);
        expect(hashRallarCrdtSnapshotEnvelope(snapshotEnvelope)).toMatchInlineSnapshot(`"crdt-fnv1a32:f81fd13d"`);
        expect(byteLengthOfRallarCrdtJson(updateEnvelope)).toMatchInlineSnapshot(`766`);
    });

    it('keeps document keys and canonical document refs', () => {
        expect(toRallarCrdtDocumentKey(roomDocumentRef)).toMatchInlineSnapshot(`"crdt:v1:rallar-test:main:room:checklist:room-1:crdt-fnv1a32:9b959271"`);
        expect(toRallarCrdtDocumentKey(appDocumentRef)).toMatchInlineSnapshot(`"crdt:v1:rallar-test::app:settings:global:crdt-fnv1a32:046a5701"`);
        expect(canonicalRallarCrdtDocumentRef(roomDocumentRef)).toMatchInlineSnapshot(
            `"{"applicationId":"rallar-test","customScope":null,"documentId":"room-1","documentType":"checklist","principalId":null,"roomRef":{"applicationId":"rallar-test","groupId":"room-1","workspaceId":"main"},"scope":"room","workspaceId":"main"}"`
        );
        expect(canonicalRallarCrdtDocumentRef(appDocumentRef)).toMatchInlineSnapshot(
            `"{"applicationId":"rallar-test","customScope":null,"documentId":"global","documentType":"settings","principalId":null,"roomRef":null,"scope":"app","workspaceId":null}"`
        );
    });

    it('keeps the hashes a document gives its local updates and snapshots', () => {
        const document = createRallarCrdtDocument<RallarCrdtJsonValue>({
            ref: roomDocumentRef,
            replicaId: 'replica-a',
            initialValue: { title: 'Start', list: [1, 2] },
            now: () => 1_000,
            createUpdateId: () => 'update-local',
            createSnapshotId: () => 'snapshot-local'
        });
        const update = applyLocalCrdtEdit(
            document,
            rallarCrdtBatch([
                { kind: 'register.set', path: ['title'], policy: 'lww', value: 'Edited' },
                { kind: 'register.set', path: ['nested', 'leaf'], policy: 'lww', value: { ok: true } }
            ])
        );

        expect(update.hash).toMatchInlineSnapshot(`"crdt-fnv1a32:a9ed4a2b"`);
        expect(document.snapshot('pin').hash).toMatchInlineSnapshot(`"crdt-fnv1a32:7bb45fbe"`);
        expect(canonicalRallarCrdtJson(document.read())).toMatchInlineSnapshot(`"{"list":[1,2],"nested":{"leaf":{"ok":true}},"title":"Edited"}"`);
    });

    it('keeps backup bundle integrity hashes', () => {
        const signedUpdate = { ...updateEnvelope, hash: hashRallarCrdtUpdateEnvelope(updateEnvelope) };
        const bundle = createRallarCrdtBackupBundle({
            exportedAtEpochMs: 9_000,
            document: roomDocumentRef,
            metadata: {
                document: roomDocumentRef,
                documentKey: toRallarCrdtDocumentKey(roomDocumentRef),
                documentRevision: 1,
                lifecycle: 'active',
                createdAtEpochMs: 7_000,
                updatedAtEpochMs: 8_000,
                archivedAtEpochMs: null,
                destroyedAtEpochMs: null,
                lastAppendSequence: 1,
                updateCount: 1,
                snapshotCount: 1,
                storedUpdateBytes: 10,
                retention: null,
                quota: null,
                projectionIds: []
            },
            snapshot: snapshotEnvelope,
            records: [{
                document: roomDocumentRef,
                documentKey: toRallarCrdtDocumentKey(roomDocumentRef),
                update: signedUpdate,
                append: {
                    appendSequence: 1,
                    acceptedAtEpochMs: 8_000,
                    actorId: 'actor-a',
                    principalId: 'principal-a',
                    sessionId: 'session-a',
                    serverId: 'server-a',
                    authorizationScope: 'room',
                    acceptedUpdateHash: signedUpdate.hash
                }
            }]
        });

        expect(bundle.integrity).toMatchInlineSnapshot(`
          {
            "bundleHash": "crdt-fnv1a32:f35412a7",
            "documentRefHash": "crdt-fnv1a32:1f17b639",
            "firstAppendSequence": 1,
            "lastAppendSequence": 1,
            "sequenceGaps": [],
            "snapshotHash": "crdt-fnv1a32:f81fd13d",
            "updateCount": 1,
            "updateHashes": {
              "update-1": "crdt-fnv1a32:c9b9ea1b",
            },
          }
        `);
    });

    it('keeps the plaintext and AAD hashes of encrypted envelopes', async () => {
        const encryptedUpdate = await encryptRallarCrdtUpdateEnvelope(updateEnvelope, pinKeyring());
        const encryptedSnapshot = await encryptRallarCrdtSnapshotEnvelope(snapshotEnvelope, pinKeyring());

        expect(encryptedUpdate.payload.encryption).toMatchInlineSnapshot(`
          {
            "aadHash": "crdt-fnv1a32:b6aa5b51",
            "algorithm": "AES-GCM-256",
            "ciphertext": "0IZGReyjo5RIJoWbsHpdErNWdl9gEI-7rxLpjhR3jc_7Jmazd8HSCzTuhhRCyQI6-D7sr37NWW1xkJgQyoDXtW1dOVculEosPah6YDTTOdgTW7lzdgh5aJTbmgcf77at2Mw9fxhoDTNq_RSSkzmWY1wMwbkP4TA6VMGAyZu4BptREzGZc-6_Xyd1ujxjWEEOCsnNlzlj5xpzQC-2pEa2NS8ILLuCOFjh8UtpTOlIQgPN1TRwsdEoRMHdXJrr103_XiRGrzpEK6Xc7ukwUpd0NLoAcePRCrKqzlcWunOyQv95PK5Afs5ShvjEpE1qAxLwuL826oB-7Rov3mqprsDnDICBzkfcwPlRaY_5GZjM3Zh3ARoKyWmursTKF9Hb_sIoDuWaZg",
            "encryptedAtEpochMs": 7000,
            "format": "rallar.crdt.encrypted-json.v1",
            "keyId": "pin-key",
            "kind": "encrypted-json",
            "nonce": "CQkJCQkJCQkJCQkJ",
            "plaintextHash": "crdt-fnv1a32:b9f427e5",
            "plaintextType": "operation-batch",
          }
        `);
        expect(encryptedUpdate.hash).toMatchInlineSnapshot(`"crdt-fnv1a32:0b9b408f"`);
        expect(encryptedSnapshot.value).toMatchInlineSnapshot(`
          {
            "aadHash": "crdt-fnv1a32:5fd94ab5",
            "algorithm": "AES-GCM-256",
            "ciphertext": "0IZASfam5c8eJcbVqDAcTPRYcl92M4KApQzClRhjtOK9Pn7jdcPRFyeimldMx084-C3-tHmADTwjw61JxMnLq20edxAfnlgrOv4lIGeMftpQG-5mNUZqaNrpzB8TueDqteN4OgFpADYrqBTe3iGEZ1wa0bITVakY6v889z8s08BWQHMwvQ",
            "encryptedAtEpochMs": 7000,
            "format": "rallar.crdt.encrypted-json.v1",
            "keyId": "pin-key",
            "kind": "encrypted-json",
            "nonce": "CQkJCQkJCQkJCQkJ",
            "plaintextHash": "crdt-fnv1a32:27d52f36",
            "plaintextType": "snapshot-body",
          }
        `);
        expect(encryptedSnapshot.hash).toMatchInlineSnapshot(`"crdt-fnv1a32:8d932f34"`);
    });
});

function pinKeyring() {
    return {
        activeKeyId: 'pin-key',
        keys: [{ keyId: 'pin-key', secret: 'rallar-crdt-pin-secret' }],
        now: () => 7_000,
        randomBytes: (length: number) => new Uint8Array(length).fill(9)
    };
}
