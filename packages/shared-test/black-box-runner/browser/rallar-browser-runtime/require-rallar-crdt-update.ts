import type { RallarCrdtUpdateRefusal } from '@shared-web/browser/rallar-crdt.ts';
import type { RallarCrdtOperationBatch, RallarCrdtUpdateEnvelope } from '@shared/crdt/crdt-types.ts';
import type { Either } from '@shared/resilience/Either.ts';

/**
 * For a caller that states failure by throwing: a recipe command, a diagnostics action, a test. Such a caller asked
 * for an edit the server stores, so an update the page refused ends it with what became of that update.
 */
export function requireRallarCrdtUpdate<TPayload extends RallarCrdtOperationBatch>(
    result: Either<RallarCrdtUpdateRefusal<TPayload>, RallarCrdtUpdateEnvelope<TPayload>>
): RallarCrdtUpdateEnvelope<TPayload> {
    return result.fold(
        (refusal) => {
            throw new Error(
                `CRDT update ${refusal.update.updateId} was refused as ${refusal.reason}. ` +
                    'The edit is in the local document; the update stays pending and is listed in ' +
                    'failedPendingUpdates(), and the server does not store it.'
            );
        },
        (update) => update
    );
}
