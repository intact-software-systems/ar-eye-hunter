import { isRallarGroupDirectorSessionActive, readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { RallarCrdtDocumentTypePolicy } from '@shared/crdt/crdt-feature-policy.ts';
import { roomGuestDocumentId } from '@shared/crdt/room-guest-document.ts';
import type { ApiCrdtGroupAuthorizationSnapshot } from './create-api-crdt-document-authorizer.ts';

interface RoomDocumentWriter {
    readonly snapshot: ApiCrdtGroupAuthorizationSnapshot;
    readonly policy: RallarCrdtDocumentTypePolicy['roomGuestAccess'];
    readonly generation: number;
    readonly documentId: string;
    readonly principalId: string;
    readonly sessionId: string;
    readonly expectedDirectorEpoch?: number;
    readonly nowEpochMs: number;
}

export function mayWriteRoomDocument(input: RoomDocumentWriter): boolean {
    const { snapshot, principalId } = input;
    switch (input.policy) {
        case 'owner': return principalId === snapshot.group.ownerPrincipalId;
        case 'contributor': return input.documentId === roomGuestDocumentId(input.generation, principalId);
        case 'director': {
            if (!snapshot.members.some(member => member.principalId === principalId && member.role !== 'spectator')) return false;
            const appointment = readRallarGroupDirectorAppointment(snapshot.group.metadata);
            return appointment !== undefined && appointment.epoch === input.expectedDirectorEpoch &&
                appointment.sessionId === input.sessionId && appointment.principalId === principalId &&
                isRallarGroupDirectorSessionActive(snapshot, appointment, input.nowEpochMs);
        }
        default: return false;
    }
}
