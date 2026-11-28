import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { resolveALMessageExpireAtMs, type ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';
import { Either } from '../../../resilience/Either.ts';
import type { WsQueueBoxServerCapacityHorizonRefusal } from './ws-queue-box-server-capacity-limits.ts';

/** The end of the ECMAScript and Temporal date range: a later deadline throws where a store converts it to a date. */
const LATEST_REPRESENTABLE_EPOCH_MS = 8_640_000_000_000_000;

export interface WsQueueBoxServerMessageDeadlineInput {
    readonly message: ALMessage;
    /** The policy the admission plans the message under: the sender's request normalized by the server's provider. */
    readonly effective: ALQosEffectivePolicy;
    readonly nowEpochMs: number;
    /** The lifetime the inbound admission gives a message that names no deadline: its store's retention. */
    readonly durableEffectTtlMs: number;
}

/**
 * The deadline the inbound admission stores for a message, from all three places a sender names one, so a gate and
 * a ledger read the value the rows expire at. One past the date range is refused before anything converts it.
 */
export function resolveWsQueueBoxServerMessageDeadline(
    input: WsQueueBoxServerMessageDeadlineInput
): Either<WsQueueBoxServerCapacityHorizonRefusal, number> {
    const deadlineAtMs = resolveALMessageExpireAtMs(input.message, input.effective) ??
        input.nowEpochMs + input.durableEffectTtlMs;
    if (deadlineAtMs <= LATEST_REPRESENTABLE_EPOCH_MS) {
        return Either.ofRight(deadlineAtMs);
    }
    return Either.ofLeft({
        code: 'capacity',
        limit: 'deadline-horizon',
        horizonAtMs: LATEST_REPRESENTABLE_EPOCH_MS,
        message: 'The message names a deadline past the representable date range.'
    });
}
