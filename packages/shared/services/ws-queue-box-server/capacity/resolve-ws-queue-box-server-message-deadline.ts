import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { resolveALMessageExpireAtMs, type ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';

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
 * a ledger read the value the rows expire at. One past the date range answers `Infinity`, past every horizon, so the
 * horizon refuses it before anything converts it to a date.
 */
export function resolveWsQueueBoxServerMessageDeadline(input: WsQueueBoxServerMessageDeadlineInput): number {
    const deadlineAtMs = resolveALMessageExpireAtMs(input.message, input.effective) ??
        input.nowEpochMs + input.durableEffectTtlMs;
    return deadlineAtMs <= LATEST_REPRESENTABLE_EPOCH_MS ? deadlineAtMs : Number.POSITIVE_INFINITY;
}
