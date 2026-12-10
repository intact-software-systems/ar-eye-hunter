import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import {
    normalizeALQosPolicy,
    resolveALQosNormalizationInput,
    type ALQosEffectivePolicy,
    type ALQosInputProvider
} from '../../../al-contracts/al-policy.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { isALUnicastAddressedTo } from '../../../al-contracts/is-al-unicast-addressed-to.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { WsQueueBoxServerReceiptTerms } from './to-ws-queue-box-server-receipt-opening.ts';

/** A client's message as the server receives it from its origin, under the server's QoS provider. */
export interface ResolveWsQueueBoxServerReceiptTermsInput {
    readonly message: ALMessage;
    readonly originPeerId: string;
    readonly serverPeerId: string;
    readonly qosProvider: ALQosInputProvider | undefined;
}

/** The policy the server holds a client's message to: its receipt terms and its live resend both read it. */
export function resolveWsQueueBoxServerClientPolicy(
    input: ResolveWsQueueBoxServerReceiptTermsInput
): ALQosEffectivePolicy {
    const { message, originPeerId, serverPeerId, qosProvider } = input;
    const qos = resolveALQosNormalizationInput(
        message,
        { selfPeerId: serverPeerId, fromPeerId: originPeerId, direction: 'inbound' },
        qosProvider
    );
    return normalizeALQosPolicy(message, qos).effective;
}

/**
 * The receipt a client's message asks the server to aggregate: a logical receipt (`receiver` or `leader`) of a
 * message not addressed to the server itself, which the server's own ACK answers. Undefined for any other message.
 */
export function resolveWsQueueBoxServerReceiptTerms(
    input: ResolveWsQueueBoxServerReceiptTermsInput
): WsQueueBoxServerReceiptTerms | undefined {
    const effective = resolveWsQueueBoxServerClientPolicy(input);
    return !isALLogicalReceiptMode(effective.ack.algo) || isALUnicastAddressedTo(input.message, input.serverPeerId)
        ? undefined
        : {
            ownDeadlineAtMs: resolveALMessageExpireAtMs(input.message, effective),
            ackTimeoutMs: effective.ack.opts.timeoutMs
        };
}
