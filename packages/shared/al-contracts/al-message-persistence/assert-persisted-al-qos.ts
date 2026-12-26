import { AL_DURABILITY_ALGOS } from '../al-policy.ts';
import {
    requireOptionalPersistedALNonEmptyString,
    requireOptionalPersistedALSafeInteger,
    requirePersistedALFields,
    requirePersistedALRecord,
    type PersistedALValue
} from './persisted-al-value-validation.ts';

const ALGORITHMS: Readonly<Record<string, readonly string[]>> = {
    delivery: ['best-effort', 'at-least-once'],
    forwarding: ['target'],
    repair: ['none', 'retransmit'],
    ack: ['none', 'hop', 'subtree', 'receiver', 'leader'],
    expiry: ['ttl-only', 'expires-at', 'fresh-until'],
    retry: ['none', 'exp-backoff'],
    dedup: ['msg-id', 'msg-id+sender'],
    supersedence: ['none', 'latest-wins'],
    fanout: ['all', 'limit', 'random-k'],
    congestion: ['drop-low', 'defer', 'reject'],
    durability: AL_DURABILITY_ALGOS,
    ownership: ['shared', 'exclusive']
};

const OPTION_KEYS: Readonly<Record<string, readonly string[]>> = {
    delivery: [],
    forwarding: ['overlayId'],
    repair: ['maxRepairs'],
    ack: ['timeoutMs'],
    expiry: ['ttlHops', 'expiresAtMs', 'maxStalenessMs'],
    retry: ['maxAttempts'],
    dedup: ['windowMs'],
    supersedence: ['supersedenceKey', 'replacesMsgId'],
    fanout: ['limit'],
    congestion: ['priority'],
    durability: [],
    ownership: []
};

/** `formerDedupOptions` are options a stored row may still name although no message may; they are read and ignored. */
export function assertPersistedALQos(value: PersistedALValue, formerDedupOptions: readonly string[] = []): void {
    const qos = requirePersistedALRecord(value, 'qos');
    requirePersistedALFields(qos, Object.keys(ALGORITHMS), []);
    for (const [aspect, allowed] of Object.entries(ALGORITHMS)) {
        const request = qos[aspect];
        if (request === undefined) {
            continue;
        }
        const requestRecord = requirePersistedALRecord(request, `qos ${aspect}`);
        requirePersistedALFields(requestRecord, ['algo', 'opts'], ['algo']);
        const algorithm = requestRecord.algo;
        if (typeof algorithm !== 'string' || !allowed.includes(algorithm)) {
            throw new TypeError(`Persisted AL qos ${aspect} algorithm is invalid; allowed: ${allowed.join(', ')}`);
        }
        if (requestRecord.opts !== undefined) {
            assertQosOptions(aspect, requestRecord.opts, aspect === 'dedup' ? formerDedupOptions : []);
        }
    }
}

function assertQosOptions(aspect: string, value: PersistedALValue, formerOptions: readonly string[]): void {
    const options = requirePersistedALRecord(value, `qos ${aspect} options`);
    requirePersistedALFields(options, [...(OPTION_KEYS[aspect] ?? []), ...formerOptions], []);
    for (const field of ['overlayId', 'supersedenceKey', 'replacesMsgId']) {
        requireOptionalPersistedALNonEmptyString(options[field], `qos ${field}`);
    }
    for (
        const field of [
            'maxRepairs',
            'timeoutMs',
            'ttlHops',
            'expiresAtMs',
            'maxStalenessMs',
            'maxAttempts',
            'windowMs',
            'limit'
        ]
    ) {
        requireOptionalPersistedALSafeInteger(options[field], 0, `qos ${field}`);
    }
    if (
        options.priority !== undefined &&
        (typeof options.priority !== 'number' || !Number.isFinite(options.priority))
    ) {
        throw new TypeError('Persisted AL qos priority is invalid');
    }
}
