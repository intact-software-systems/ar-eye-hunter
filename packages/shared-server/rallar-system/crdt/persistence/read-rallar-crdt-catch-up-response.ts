import {
    RALLAR_CRDT_PROTOCOL_VERSION,
    type RallarCrdtAdminReadRepository,
    type RallarCrdtCatchUpRequestEnvelope,
    type RallarCrdtCatchUpResponseEnvelope
} from '@shared/crdt/mod.ts';

/** The most updates one catch-up request reads, whatever it asks for. The page asks for the rest next. */
const MAX_CATCH_UP_UPDATE_COUNT = 100;

export interface ReadRallarCrdtCatchUpResponseInput {
    readonly repository: Pick<RallarCrdtAdminReadRepository, 'listAfter' | 'readSnapshot'>;
    readonly request: Omit<RallarCrdtCatchUpRequestEnvelope, 'protocolVersion' | 'replicaId' | 'createdAtEpochMs'>;
    readonly now: () => number;
}

/** What the log holds for a catch-up request, over WS and HTTP alike. */
export async function readRallarCrdtCatchUpResponse(
    { repository, request, now }: ReadRallarCrdtCatchUpResponseInput
): Promise<RallarCrdtCatchUpResponseEnvelope> {
    const page = await repository.listAfter({
        document: request.document,
        afterSequence: request.afterSequence,
        afterCursor: request.afterCursor,
        limit: Math.min(request.maxUpdateCount ?? MAX_CATCH_UP_UPDATE_COUNT, MAX_CATCH_UP_UPDATE_COUNT)
    });
    const snapshot = request.includeSnapshot === false
        ? undefined
        : await repository.readSnapshot(request.document);
    return {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        requestId: request.requestId,
        document: request.document,
        createdAtEpochMs: now(),
        snapshot,
        page
    };
}
