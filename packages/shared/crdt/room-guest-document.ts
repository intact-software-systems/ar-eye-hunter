import { isSameGroupRef } from '../api/api-type-utils.ts';
import type { GroupRef } from '../api/group-types.ts';
import { selectRallarCrdtDocumentTypePolicy, type RallarCrdtDocumentTypePolicy } from './crdt-feature-policy.ts';
import type { RallarCrdtDocumentRef, RallarCrdtJsonValue } from './crdt-types.ts';

export const ROOM_GUEST_DOCUMENT_PUBLISHER = 'rallar:room-document:append';

export interface RoomDocumentWriteOptions {
    readonly expectedDirectorEpoch?: number;
}

/** Director authorization is an optional extension on submitted room updates. */
export function readRoomDocumentDirectorEpoch(envelope: object): number | undefined {
    return 'expectedDirectorEpoch' in envelope && typeof envelope.expectedDirectorEpoch === 'number'
        ? envelope.expectedDirectorEpoch : undefined;
}

export function roomGuestDocumentId(generation: number, principalId?: string): string {
    if (!Number.isSafeInteger(generation) || generation < 1 || principalId === '') throw new TypeError('Invalid room document identity');
    return principalId === undefined ? String(generation) : JSON.stringify([generation, principalId]);
}

export function roomGuestDocumentPrincipal(documentId: string, generation: number): string | undefined {
    let tuple: RallarCrdtJsonValue;
    try { tuple = JSON.parse(documentId); } catch { return undefined; }
    if (!Array.isArray(tuple) || tuple.length !== 2 || tuple[0] !== generation || typeof tuple[1] !== 'string' || !tuple[1]) return undefined;
    return JSON.stringify(tuple) === documentId ? tuple[1] : undefined;
}

export function roomGuestDocumentPolicy(document: RallarCrdtDocumentRef, policies: readonly RallarCrdtDocumentTypePolicy[]) {
    const policy = selectRallarCrdtDocumentTypePolicy(document, policies);
    return policy?.documentType === document.documentType && policy.scope === 'room' && policy.rollout !== 'disabled'
        ? policy.roomGuestAccess : undefined;
}

interface RoomGuestDocumentMatch {
    readonly document: RallarCrdtDocumentRef;
    readonly room: GroupRef;
    readonly generation: number | undefined;
    readonly access: RallarCrdtDocumentTypePolicy['roomGuestAccess'];
}

export function roomGuestDocumentMatches({ document, room, generation, access }: RoomGuestDocumentMatch): boolean {
    if (!access || typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 1 ||
        document.scope !== 'room' || document.applicationId !== room.applicationId || document.workspaceId !== room.workspaceId ||
        !document.roomRef || !isSameGroupRef(room, document.roomRef) || document.principalId !== undefined || document.customScope !== undefined) return false;
    return access !== 'contributor' ? document.documentId === String(generation) : roomGuestDocumentPrincipal(document.documentId, generation) !== undefined;
}
