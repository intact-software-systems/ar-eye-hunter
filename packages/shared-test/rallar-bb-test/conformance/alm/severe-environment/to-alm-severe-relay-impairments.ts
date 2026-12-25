import type { NetworkImpairmentLinkKind } from '../../../../network-impairment/create-network-impairment-link.ts';
import type { NetworkImpairment } from '../../../../network-impairment/network-impairment.ts';
import type { AlmSevereCondition } from './create-alm-severe-conditions.ts';

/** What each of the lane's two relays does to its traffic at one time. */
export type AlmSevereRelayImpairments = Readonly<Record<NetworkImpairmentLinkKind, NetworkImpairment>>;

/** The condition as each relay applies it; loss and a queue limit are the datagram relay's alone. */
export function toAlmSevereRelayImpairments(condition: AlmSevereCondition, seed: number): AlmSevereRelayImpairments {
    const { shortest, longest } = condition.delayMs.value;
    const stream: NetworkImpairment = {
        latencyMs: shortest,
        jitterMs: longest - shortest,
        lossRatio: 0,
        bytesPerSecond: condition.bytesPerSecond.value,
        queueLimitMs: 'unbounded',
        seed
    };
    return {
        stream,
        datagram: { ...stream, lossRatio: condition.lossRatio.value, queueLimitMs: condition.queueLimitMs.value }
    };
}
