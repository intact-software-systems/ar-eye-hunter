import type {
    RallarCrdtLiveSendOutcome,
    RallarCrdtTransportSendResult
} from '@shared-web/browser/crdt/browser-crdt-transport.ts';

/**
 * The carrier result that refused one update send as oversized, when no carrier admitted that send. The limit binds
 * on every carrier and on every retry, so one such refusal settles the send; its `reason` is the refusal's own text,
 * where the outcome's `reason` is the first carrier's.
 */
export function resolveRallarCrdtOversizedRefusal(
    outcome: RallarCrdtLiveSendOutcome
): RallarCrdtTransportSendResult | undefined {
    if (outcome.sentCount > 0) {
        return undefined;
    }
    return outcome.results.find((result) =>
        result.failure?.kind === 'refused' && result.failure.reason === 'oversized'
    );
}
