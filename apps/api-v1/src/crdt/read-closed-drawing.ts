import type { GroupRef } from '@shared/api/group-types.ts';
import { DROPWORKS_DRAWING_TYPE, type DrawingState } from '@shared/crdt/dropworks-drawing.ts';
import { toRallarCrdtDocumentKey } from '@shared/crdt/mod.ts';
import type { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { CRDT_APPEND_PROJECTIONS } from '@shared-server/rallar-system/crdt/persistence/crdt-append-projection.ts';
import { decodeDrawingProjection } from './dropworks-append-policy.ts';

/** Closure is terminal. A successor binding can rely on the immutable drawing acknowledged by the old attempt. */
export async function readClosedDrawing(repository: Pick<PSqlRuntimeStateRepository, 'findEntry'>, room: GroupRef, attempt: number): Promise<DrawingState | null> {
    const documentKey = toRallarCrdtDocumentKey({
        applicationId: room.applicationId, workspaceId: room.workspaceId, scope: 'room', roomRef: room,
        documentType: DROPWORKS_DRAWING_TYPE, documentId: room.groupId + '.' + attempt
    });
    const entry = await repository.findEntry(CRDT_APPEND_PROJECTIONS, documentKey);
    const drawing = decodeDrawingProjection(entry?.value ?? null);
    return drawing?.frozen && drawing.attempt === attempt ? drawing : null;
}
