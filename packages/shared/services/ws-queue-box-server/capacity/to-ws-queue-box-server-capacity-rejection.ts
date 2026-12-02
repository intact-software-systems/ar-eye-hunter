import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import type { WsQueueBoxServerCapacityRefusal } from './ws-queue-box-server-capacity-limits.ts';

/**
 * The rejection a refused frame or message is answered with: the refusal's code and message only, so its own fields
 * (`retryAfterMs`, which can be `Infinity`; `horizonAtMs`; `field`) never reach a serialized rejection.
 */
export function toWsQueueBoxServerCapacityRejection(refusal: WsQueueBoxServerCapacityRefusal): ALMessageRejection {
    return { code: refusal.code, message: refusal.message };
}
