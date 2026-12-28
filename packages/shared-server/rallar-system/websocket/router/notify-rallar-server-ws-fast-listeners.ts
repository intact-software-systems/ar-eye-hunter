import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { decodeRallarServerWsIngress, toRallarServerWsMessage } from './decode-rallar-server-ws-ingress.ts';
import type { RallarServerWsMessageContext } from './rallar-server-ws-router-contracts.ts';
import type { RallarServerWsTopicRegistry } from './rallar-server-ws-topic-registry.ts';

export interface NotifyRallarServerWsFastListenersInput {
    readonly registry: Pick<RallarServerWsTopicRegistry, 'hasListener' | 'notifyListeners'>;
    readonly message: ALMessage;
    readonly nowEpochMs: number;
    readonly createContext: () => RallarServerWsMessageContext;
}

/**
 * Runs what subscribed to a fast message's topic here, once the message went to its recipients. It is not waited for,
 * so a slow or failing listener costs no recipient anything (D1251).
 */
export function notifyRallarServerWsFastListeners(input: NotifyRallarServerWsFastListenersInput): void {
    const { registry, message, nowEpochMs, createContext } = input;
    const decoded = decodeRallarServerWsIngress(message);
    if (decoded.kind !== 'decoded' || !registry.hasListener(message)) {
        return;
    }
    void registry.notifyListeners(toRallarServerWsMessage(decoded.value, message, nowEpochMs), createContext()).catch(
        (error) => console.error('A listener of a fast message failed:', toError(error))
    );
}
