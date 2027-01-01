import { describe, expect, it } from 'vitest';

import { newALAckControlMessage, newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { computeALInboundWorkEntry, toALInboundWorkEntryWithPayload } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { resolveALWorkEntryDueAtMs } from '@shared/alm/work/read-al-work-ready-at.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../../al-control-test-payloads.ts';

const ID = { v: 4, msgId: 'control', senderId: 'r', ts: 1_000, traceId: 'trace' } as const;
const PEERS = { fromPeerId: 'r', toPeerId: 'a' };
/** What the relay `r` passes on for the leaf `c`. */
const ACK = newALAckControlMessage(ID, toTestALAckPayload({ ...PEERS, ackedMsgId: 'm', logicalRecipientPeerId: 'c' }));
/** The own ACK of a peer that has nobody below it. */
const LEAF_ACK = newALAckControlMessage(ID, toTestALAckPayload({ ...PEERS, ackedMsgId: 'm' }));
const NACK = newALNackControlMessage(ID, toTestALNackPayload({ ...PEERS, msgId: 'm', reason: 'not-subscribed' }));

function computeWork(observedAtMs: number, sent: Partial<{ msg: typeof ACK; carrier: 'rtc' | 'ws'; }> = {}) {
    return computeALInboundWorkEntry({
        namespace: 'test',
        effectId: `effect-${observedAtMs}`,
        payload: { kind: 'send-control', msg: sent.msg ?? ACK },
        observedAtMs,
        expireAtTimestamp: 60_000,
        carrier: sent.carrier ?? 'rtc',
        signsForRecipient: false
    });
}

function computeDueAtMs(...input: Parameters<typeof computeWork>): number {
    return resolveALWorkEntryDueAtMs(computeWork(...input).entry);
}

describe('when a control that a peer sends about a message is due', () => {
    it('makes the RTC ACKs that a relay sends in one stretch of 25 ms due together, at its end', () => {
        expect([1_001, 1_010, 1_024, 1_025].map((atMs) => computeDueAtMs(atMs))).toEqual([1_025, 1_025, 1_025, 1_025]);
        expect(computeDueAtMs(1_026)).toBe(1_050);
    });

    it('lets a leaf, which has nothing to wait for, confirm at once', () => {
        expect(computeDueAtMs(1_001, { msg: LEAF_ACK })).toBe(1_001);
    });

    it('leaves a refusal, and an ACK over the WebSocket, due at once', () => {
        expect(computeDueAtMs(1_001, { msg: NACK })).toBe(1_001);
        expect(computeDueAtMs(1_001, { carrier: 'ws' })).toBe(1_001);
    });

    it('does not move an ACK further when its signature is put in', () => {
        const write = computeWork(1_001);

        const signed = toALInboundWorkEntryWithPayload(write, 'test', write.payload);

        expect(resolveALWorkEntryDueAtMs(signed.entry)).toBe(1_025);
    });
});
