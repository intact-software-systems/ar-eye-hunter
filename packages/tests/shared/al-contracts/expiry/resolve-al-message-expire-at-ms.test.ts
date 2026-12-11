import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import {
    resolveALMessageEffectiveExpireAtMs,
    resolveALMessageExpireAtMs
} from '@shared/al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import {
    describe,
    expect,
    it
} from 'vitest';

const message: ALMessage = Object.freeze({
    id: Object.freeze({ v: 4, msgId: 'deadline-message', senderId: 'sender', ts: 1_000, traceId: 'trace-al-message-expiry' }),
    route: Object.freeze({ topicId: 'chat', contextId: 'room', resourceId: 'message' }),
    payload: Object.freeze({ typeId: 'chat.v1', resource: '{}' }),
    delivery: Object.freeze({ reliability: 'at-least-once', ack: 'receiver' })
});

describe('AL message expiry', () => {
    it.each([
        { messageDeadline: 5_000, policyDeadline: 2_000, expected: 2_000 },
        { messageDeadline: 2_000, policyDeadline: 5_000, expected: 2_000 },
        { messageDeadline: undefined, policyDeadline: 2_000, expected: 2_000 },
        { messageDeadline: 2_000, policyDeadline: undefined, expected: 2_000 }
    ])('keeps the earliest envelope and effective policy deadline: $messageDeadline / $policyDeadline', ({ messageDeadline, policyDeadline, expected }) => {
        const msg = Object.freeze({ ...message, constraints: Object.freeze({ expiresAtMs: messageDeadline }) });
        const effective = Object.freeze({
            ...normalizeALQosPolicy(msg).effective,
            expiry: Object.freeze({ algo: 'expires-at' as const, opts: Object.freeze({ expiresAtMs: policyDeadline }) })
        });
        const before = structuredClone({ msg, effective });

        expect(resolveALMessageExpireAtMs(msg, effective)).toBe(expected);
        expect(resolveALMessageExpireAtMs(msg, effective)).toBe(expected);
        expect({ msg, effective }).toEqual(before);
    });

    it('reads the message QoS deadline when no effective policy was supplied', () => {
        const msg: ALMessage = {
            ...message,
            constraints: { expiresAtMs: 10_000 },
            qos: { expiry: { algo: 'expires-at', opts: { expiresAtMs: 2_000 } } }
        };
        expect(resolveALMessageExpireAtMs(msg)).toBe(2_000);
    });

    it.each([
        { createdTs: undefined, expected: 1_500 },
        { createdTs: 800, expected: 1_300 }
    ])('anchors freshness to the original creation time: $createdTs', ({ createdTs, expected }) => {
        const msg: ALMessage = {
            ...message,
            audit: { createdTs },
            constraints: { expiresAtMs: 10_000 },
            qos: { expiry: { algo: 'fresh-until', opts: { expiresAtMs: 2_000, maxStalenessMs: 500 } } }
        };
        expect(resolveALMessageExpireAtMs(msg)).toBe(expected);
        expect(resolveALMessageEffectiveExpireAtMs(msg)).toBe(expected);
    });

    it('does not extend an admitted deadline when the effective policy changes', () => {
        const msg: ALMessage = {
            ...message,
            constraints: { expiresAtMs: 2_000 },
            qos: { expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 1_000 } } }
        };
        const changed = normalizeALQosPolicy(msg, {
            request: { expiry: { algo: 'expires-at', opts: { expiresAtMs: 10_000 } } }
        }).effective;
        expect(resolveALMessageExpireAtMs(msg, changed)).toBe(2_000);
    });

    it('uses the selected effective policy instead of also enforcing the superseded QoS request', () => {
        const msg: ALMessage = {
            ...message,
            qos: { expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 500 } } }
        };
        const effective = normalizeALQosPolicy(msg, {
            request: { expiry: { algo: 'expires-at', opts: { expiresAtMs: 5_000 } } }
        }).effective;

        expect(resolveALMessageExpireAtMs(msg)).toBe(1_500);
        expect(resolveALMessageExpireAtMs(msg, effective)).toBe(5_000);
        expect(resolveALMessageExpireAtMs({ ...msg, constraints: { expiresAtMs: 2_000 } }, effective)).toBe(2_000);
    });

    it.each([
        { messageHops: 0, policyHops: 5 },
        { messageHops: 5, policyHops: 0 },
        { messageHops: undefined, policyHops: 0 }
    ])('expires when either applicable hop budget is exhausted: $messageHops / $policyHops', ({ messageHops, policyHops }) => {
        const msg: ALMessage = {
            ...message,
            constraints: { ttlHops: messageHops, expiresAtMs: 10_000 },
            qos: { expiry: { algo: 'ttl-only', opts: { ttlHops: policyHops } } }
        };
        expect(resolveALMessageExpireAtMs(msg)).toBe(0);
    });

    it('does not turn a missing temporal constraint or an inactive freshness option into a delivery TTL', () => {
        const msg: ALMessage = {
            ...message,
            constraints: { ttlHops: 5 },
            qos: { expiry: { algo: 'ttl-only', opts: { maxStalenessMs: 500 } } }
        };
        expect(resolveALMessageExpireAtMs(message)).toBeUndefined();
        expect(resolveALMessageExpireAtMs(msg)).toBeUndefined();
        expect(resolveALMessageEffectiveExpireAtMs(msg)).toBeUndefined();
    });
});

describe('AL message effective expiry', () => {
    it.each(
        [
            {
                source: 'constraints.expiresAtMs',
                msg: { ...message, constraints: { expiresAtMs: 2_000 } },
                expected: 2_000
            },
            {
                source: 'qos.expiry.opts.expiresAtMs',
                msg: { ...message, constraints: { expiresAtMs: 10_000 }, qos: { expiry: { algo: 'expires-at', opts: { expiresAtMs: 3_000 } } } },
                expected: 3_000
            },
            {
                source: 'a fresh-until chat.v1 send at the default staleness',
                msg: { ...message, qos: { expiry: { algo: 'fresh-until' } } },
                expected: 61_000
            },
            {
                source: 'a fresh-until chat.typing.v1 send at the default staleness',
                msg: { ...message, payload: { ...message.payload, typeId: 'chat.typing.v1' }, qos: { expiry: { algo: 'fresh-until' } } },
                expected: 6_000
            }
        ] satisfies readonly { source: string; msg: ALMessage; expected: number; }[]
    )('reads the deadline from $source', ({ msg, expected }) => {
        expect(resolveALMessageEffectiveExpireAtMs(msg)).toBe(expected);
    });

    it('states no deadline for a message that names none', () => {
        expect(resolveALMessageEffectiveExpireAtMs(message)).toBeUndefined();
    });
});
