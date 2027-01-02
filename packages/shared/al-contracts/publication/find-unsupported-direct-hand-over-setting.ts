import type { ALMessage } from '../al-contract.ts';
import type { ALQosPolicyRequest, ALSupersedenceAlgo } from '../al-policy.ts';

/** The settings that ask for nothing beyond what a message gets that is passed on at once and stored nowhere. */
const DIRECT_QOS: Readonly<Record<Exclude<keyof ALQosPolicyRequest, 'supersedence'>, readonly string[]>> = {
    delivery: ['best-effort'],
    forwarding: ['target'],
    repair: ['none'],
    ack: ['none'],
    expiry: ['ttl-only', 'expires-at', 'fresh-until'],
    retry: ['none'],
    dedup: ['msg-id'],
    fanout: ['all'],
    congestion: [],
    durability: ['volatile'],
    ownership: ['shared']
};

/**
 * The first setting of a message that nobody can keep who passes it on at once and stores nothing, or `undefined`.
 * `supersedence` is the one the message may ask for: `latest-wins` only where the newest value is kept apart.
 */
export function findUnsupportedDirectHandOverSetting(
    { delivery, ordering, qos }: ALMessage,
    supersedence: ALSupersedenceAlgo
): string | undefined {
    if (delivery?.ack !== 'none') {
        return `ack '${delivery?.ack}'`;
    }
    if (delivery.ownership === 'exclusive') {
        return `ownership 'exclusive'`;
    }
    if (ordering !== undefined) {
        return 'ordering';
    }
    const supported = { ...DIRECT_QOS, supersedence: ['none', supersedence] };
    const aspect = (Object.keys(supported) as readonly (keyof ALQosPolicyRequest)[]).find((name) => {
        const requested = qos?.[name];
        return requested !== undefined && !supported[name].includes(requested.algo);
    });
    return aspect === undefined ? undefined : `qos ${aspect} '${qos?.[aspect]?.algo}'`;
}
