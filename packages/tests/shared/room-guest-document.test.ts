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
