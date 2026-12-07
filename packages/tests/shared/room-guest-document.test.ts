import { expect, test } from 'vitest';
import { roomGuestDocumentId, roomGuestDocumentPrincipal } from '@shared/crdt/room-guest-document.ts';
import { decodeRallarCrdtDocumentTypePolicy } from '@shared/crdt/crdt-policy-codec.ts';

test('contribution identities preserve generation and principal across punctuation', () => {
    const principal = 'p/["x"]';
    expect(roomGuestDocumentId(2)).toBe('2');
    const id = roomGuestDocumentId(2, principal);
    expect(roomGuestDocumentPrincipal(id, 2)).toBe(principal);
    expect(roomGuestDocumentPrincipal(id, 1)).toBeUndefined();
    expect(roomGuestDocumentPrincipal('[2, "p"]', 2)).toBeUndefined();
});

test('guest policy opts in an exact room document type', () => {
    const policy = { documentType: 'notes', scope: 'room', rollout: 'production', roomGuestAccess: 'contributor' };
    expect(decodeRallarCrdtDocumentTypePolicy(policy)).toEqual(policy);
    expect(() => decodeRallarCrdtDocumentTypePolicy({ ...policy, documentType: '*' })).toThrow();
});

test('director documents preserve the authored epoch across encode, hash and validation', async () => {
    const { createRallarCrdtDocument, hashRallarCrdtUpdateEnvelope, validateRallarCrdtUpdateEnvelope } = await import('@shared/crdt/mod.ts');
    const policy = { documentType: 'minutes', scope: 'room', rollout: 'production', roomGuestAccess: 'director' };
    expect(decodeRallarCrdtDocumentTypePolicy(policy)).toEqual(policy);
    const roomRef = { applicationId: 'conference', workspaceId: 'default', groupId: 'meeting' };
    const document = createRallarCrdtDocument({ ref: { applicationId: 'conference', workspaceId: 'default', scope: 'room',
        documentType: 'minutes', documentId: '1', roomRef }, replicaId: 'chair' });
    const update = document.createLocalUpdate({ kind: 'batch', operations: [
        { kind: 'register.set', path: ['title'], policy: 'lww', value: 'Meeting' }
    ] }, { expectedDirectorEpoch: 3 });
    expect(update.expectedDirectorEpoch).toBe(3);
    expect(update.hash).toBe(hashRallarCrdtUpdateEnvelope(update));
    expect(hashRallarCrdtUpdateEnvelope({ ...update, expectedDirectorEpoch: 4 })).not.toBe(update.hash);
    expect(validateRallarCrdtUpdateEnvelope({ ...update, expectedDirectorEpoch: 0 }).valid).toBe(false);
});
