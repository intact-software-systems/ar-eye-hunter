import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { isALVolatileBestEffortPublication } from '../../al-contracts/publication/is-al-volatile-best-effort-publication.ts';
import { computeRallarServerWsFanouts } from './compute-rallar-server-ws-fanouts.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';

/** A live publication never enters an outbox (D482): refused when any fanout it would be published on is `outbox`. */
export function isRallarServerWsRefusedLivePublication(
    declarations: RallarServerWsTopicDeclarations,
    message: ALMessage,
    serverPeerId: string
): boolean {
    return isALVolatileBestEffortPublication(message) &&
        computeRallarServerWsFanouts(declarations, message, serverPeerId).includes('outbox');
}
