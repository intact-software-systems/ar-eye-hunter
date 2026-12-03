import type { RallarCrdtLiveSendOutcome } from '@shared-web/browser/crdt/browser-crdt-transport.ts';

/** The limit binds on every carrier and on every retry, so one such refusal with no admission settles it. */
export function isRallarCrdtOversizedRefusal(outcome: RallarCrdtLiveSendOutcome): boolean {
    return outcome.sentCount === 0 &&
        outcome.results.some((result) => result.failure?.kind === 'refused' && result.failure.reason === 'oversized');
}
