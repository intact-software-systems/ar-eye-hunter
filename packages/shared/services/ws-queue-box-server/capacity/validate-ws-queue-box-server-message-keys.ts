import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type {
    WsQueueBoxServerCapacityIdLengthRefusal,
    WsQueueBoxServerCapacityKeyField
} from './ws-queue-box-server-capacity-limits.ts';

/**
 * The id rule: the five keys a sender chooses and names on a message, each at most `maxCharacters` long, since each
 * becomes part of a row key the server keeps (the message id; the ordering key; the semantic dedup key; the
 * supersedence key; the id a supersedence replaces, which keys `supersedence:replacement:`). The default semantic key the
 * server builds when none is named is not judged here: it joins the claimed sender id, which the origin check
 * proves before any write, and the three route ids, which the envelope bounds at 128 characters each.
 */
export function validateWsQueueBoxServerMessageKeys(
    message: ALMessage,
    maxCharacters: number
): readonly WsQueueBoxServerCapacityIdLengthRefusal[] {
    const keys: readonly (readonly [WsQueueBoxServerCapacityKeyField, string | undefined])[] = [
        ['message-id', message.id.msgId],
        ['ordering-key', message.ordering?.orderingKey],
        ['semantic-key', message.qos?.dedup?.opts?.semanticKey],
        ['supersedence-key', message.qos?.supersedence?.opts?.supersedenceKey],
        ['replaces-message-id', message.qos?.supersedence?.opts?.replacesMsgId]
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
