import { expect, it } from 'vitest';

import { computeSignalTransit } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/negotiation/compute-signal-transit.ts';
import type { NegotiationHistory } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/negotiation/decode-negotiation-histories.ts';

const sessions = new Map([['private-a', 'a'], ['private-b', 'b'], ['private-c', 'c']]);
const common = { typeId: 'rtc-signaling', msgId: 'private-message', traceId: 'private-trace', corrId: 'private-correlation' };
const written = {
    kind: 'signal-transport',
    msgId: common.msgId,
    traceId: common.traceId,
    senderId: 'private-a',
    disposition: 'admission',
    admission: 'admitted'
};
const admission = { ...common, kind: 'admission-outcome', fromPeerId: 'private-a', outcome: 'committed', reason: 'admitted' };
const consumer = { ...common, kind: 'consumer-invocation', outcome: 'returned' };

function history(agentId: string, ...events: Record<string, string>[]): NegotiationHistory {
    return {
        agentId,
        session: 'private-' + agentId,
        actor: undefined,
        roomRef: { groupId: 'test', applicationId: 'rallar-server', workspaceId: 'default' },
        start: 1,
        readiness: 'pending',
        verdict: undefined,
        samples: events.map((data, i) => ({
            event: {
                kind: 'diagnostic',
                topic: data.kind === 'signal-transport' ? 'rallar.browser.rtc.signaling_diagnostics' : 'rallar.browser.alm.inbound_diagnostics'
            },
            payload: { data },
            at: i,
            runtime: { eventId: String(i), eventOrdinal: i + 1, runtimeId: 'r', generation: 1, assignment: undefined, sequenceKeys: [] }
        }))
    };
}

it('matches written signals to receiver admission and return once across retries without publishing identifiers', () => {
    const result = computeSignalTransit([
        history('b', admission, { ...consumer, outcome: 'retry' }, consumer),
        history('a', written, { ...written, msgId: 'other' })
    ], sessions);
    expect(result).toEqual({ sent: 2, matchedAdmissions: 1, consumerReturns: 1, ambiguous: 0 });
    expect(JSON.stringify(result)).not.toContain('private');
});

it('withholds credit for a different sender, unrelated trace, refused write or mismatched consumer', () => {
    for (const altered of [{ ...admission, fromPeerId: 'private-c' }, { ...admission, traceId: 'unrelated' }, { ...admission, typeId: 'unrelated' }]) {
        expect(computeSignalTransit([history('a', written), history('b', altered, consumer)], sessions).matchedAdmissions).toBe(0);
    }
    expect(computeSignalTransit([history('a', { ...written, admission: 'unroutable' }), history('b', admission)], sessions).sent).toBe(0);
    expect(computeSignalTransit([history('a', written), history('b', admission), history('c', consumer)], sessions).consumerReturns).toBe(0);
});

it('never chooses a winner for conflicting recipient evidence', () => {
    expect(computeSignalTransit([history('a', written), history('b', admission, consumer), history('c', admission)], sessions)).toEqual({
        sent: 1,
        matchedAdmissions: 0,
        consumerReturns: 0,
        ambiguous: 1
    });
});
