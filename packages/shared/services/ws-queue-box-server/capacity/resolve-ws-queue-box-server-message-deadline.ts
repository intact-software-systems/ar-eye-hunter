import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';

/** The end of the ECMAScript and Temporal date range: a later deadline throws where a store converts it to a date. */
const LATEST_REPRESENTABLE_EPOCH_MS = 8_640_000_000_000_000;

export interface WsQueueBoxServerMessageDeadlineInput {
    readonly message: ALMessage;
    /** The policy the admission plans the message under: the sender's request normalized by the server's provider. */
    readonly effective: ALQosEffectivePolicy;
    /** Read from the same clock the inbound admission reads for the attempt that stores the message. */
    readonly nowEpochMs: number;
    /** The lifetime the inbound admission gives a message that names no deadline: its store's own retention value. */
    readonly durableEffectTtlMs: number;
}

/**
 * The deadline the inbound admission stores for a message, from all three places a sender names one. One past the
 * date range answers `Infinity`, past every horizon, so the horizon refuses it before anything converts it to a date.
 *
 * A named deadline is the very value the rows expire at. For a message that names none, the admission adds the
 * lifetime to its own later clock read, so its rows outlive a charge made at `nowEpochMs` by the time from this read
 * to the admission's: at most the frames of one connection in flight together, which the connection gate caps. That
 * bound holds only while the wiring keeps three conditions: `nowEpochMs` and the admission read one clock; the gate
 * receives the store's own `durableEffectTtlMs`; and the connection gate settles a frame only after
 * `acceptIncomingMessage` has resolved for it.
 */
export function resolveWsQueueBoxServerMessageDeadline(input: WsQueueBoxServerMessageDeadlineInput): number {
    const deadlineAtMs = resolveALMessageExpireAtMs(input.message, input.effective) ??
        input.nowEpochMs + input.durableEffectTtlMs;
    return deadlineAtMs <= LATEST_REPRESENTABLE_EPOCH_MS ? deadlineAtMs : Number.POSITIVE_INFINITY;
}
