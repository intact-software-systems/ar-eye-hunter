import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { decodeRallarServerWsIngress, toRallarServerWsMessage } from './decode-rallar-server-ws-ingress.ts';
import type { RallarServerWsMessageContext, RallarServerWsRouterOptions } from './rallar-server-ws-router-contracts.ts';
import type { RallarServerWsTopicRegistry } from './rallar-server-ws-topic-registry.ts';

export interface DeliverRallarServerWsFastMessageInput {
    readonly message: ALMessage;
    readonly scope: StateScope;
    readonly fastMessages: RallarServerWsRouterOptions['fastMessages'];
    readonly registry: Pick<RallarServerWsTopicRegistry, 'hasListener' | 'notifyListeners'>;
    readonly nowEpochMs: () => number;
    readonly createContext: () => RallarServerWsMessageContext;
}

/**
 * The recipients are served first; what subscribed to the topic here runs after that and is not waited for, so a slow
 * or failing listener costs no recipient anything (D1251).
 */
export async function deliverRallarServerWsFastMessage(input: DeliverRallarServerWsFastMessageInput): Promise<void> {
    const { message, scope, fastMessages, registry, nowEpochMs, createContext } = input;
    const isAdmitted = await fastMessages?.accept(message, scope) === true;
    if (!isAdmitted || !registry.hasListener(message)) {
        return;
    }
    const decoded = decodeRallarServerWsIngress(message);
    if (decoded.kind === 'decoded') {
        void registry.notifyListeners(toRallarServerWsMessage(decoded.value, message, nowEpochMs()), createContext())
            .catch((error) => console.error('A listener of a fast message failed:', toError(error)));
    }
}
