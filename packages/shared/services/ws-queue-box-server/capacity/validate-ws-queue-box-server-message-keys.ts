import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type {
    WsQueueBoxServerCapacityIdLengthRefusal,
    WsQueueBoxServerCapacityKeyField
} from './ws-queue-box-server-capacity-limits.ts';

/**
 * The id rule: every key the sender chose and named on the message, each at most `maxCharacters` long, since each
 * becomes part of a row key the server keeps. Keys the server derives itself are not the sender's and are not judged.
 */
export function validateWsQueueBoxServerMessageKeys(
    message: ALMessage,
    maxCharacters: number
): readonly WsQueueBoxServerCapacityIdLengthRefusal[] {
    const keys: readonly (readonly [WsQueueBoxServerCapacityKeyField, string | undefined])[] = [
        ['message-id', message.id.msgId],
        ['ordering-key', message.ordering?.orderingKey],
        ['semantic-key', message.qos?.dedup?.opts?.semanticKey],
        ['supersedence-key', message.qos?.supersedence?.opts?.supersedenceKey]
    ];
    return keys.flatMap(([field, key]) =>
        key === undefined || key.length <= maxCharacters ? [] : [{
            code: 'capacity' as const,
            limit: 'id-length' as const,
            field,
            maxCharacters,
            message: `The ${field} is ${key.length} characters, over the limit of ${maxCharacters}.`
        }]
    );
}
