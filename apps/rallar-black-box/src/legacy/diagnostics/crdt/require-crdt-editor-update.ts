import type { RallarCrdtUpdateRefusal } from '@shared-web/browser/rallar-crdt.ts';
import type { RallarCrdtOperationBatch, RallarCrdtUpdateEnvelope } from '@shared/crdt/crdt-types.ts';
import type { Either } from '@shared/resilience/Either.ts';

/** An editor action shows the operator what it throws, so an update the page refused ends the action as an error. */
export function requireCrdtEditorUpdate(
    result: Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<RallarCrdtOperationBatch>>
): RallarCrdtUpdateEnvelope<RallarCrdtOperationBatch> {
    return result.fold(
        (refusal) => {
            throw new Error(
                `CRDT update ${refusal.update.updateId} was refused as ${refusal.reason}. ` +
                    'The edit stays in this browser; peers and the server never receive it. ' +
                    'It is listed in failedPendingUpdates().'
            );
        },
        (update) => update
    );
}
