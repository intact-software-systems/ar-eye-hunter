import type { RallarCrdtUpdateRefusal } from '@shared-web/browser/rallar-crdt.ts';
import type { RallarCrdtOperationBatch, RallarCrdtUpdateEnvelope } from '@shared/crdt/crdt-types.ts';
import type { Either } from '@shared/resilience/Either.ts';

/**
 * For a caller that states failure by throwing: a recipe command, a diagnostics action, a test. Such a caller asked
 * for an applied edit, so an edit the page refused ends it with the sizes it was refused for.
 */
export function requireRallarCrdtUpdate<TPayload extends RallarCrdtOperationBatch>(
    result: Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>
): RallarCrdtUpdateEnvelope<TPayload> {
    return result.fold(
        (refusal) => {
            throw new Error(
                `CRDT edit was refused as ${refusal.reason}: its update is ${refusal.payloadBytes} bytes, over the ` +
                    `${refusal.maxPayloadBytes}-byte limit. The edit was not applied.`
            );
        },
        (update) => update
    );
}
