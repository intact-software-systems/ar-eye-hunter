import { expect, it } from 'vitest';

import { computeRtcSignalingTrace } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-signaling-trace.ts';
import type { ApiJsonObject } from '../../../shared/api/api-json-value.ts';

const id = { senderId: 'private-a', msgId: 'private:m', traceId: 'private-trace' };
const recipient = 'private-b';
function event(agentId: string, topic: string, data: ApiJsonObject) {
    const kind = topic === 'rallar.browser.closed' ? 'event' : 'diagnostic';
    return {
        status: 'parsed' as const,
        lineNumber: 1,
        value: {
            agentId,
            kind: 'rtc-diagnostic',
            status: kind,
            atEpochMs: 99,
            value: { kind, topic, connection: 'room', atEpochMs: 21, payload: { data } }
        }
    };
}

const offer = event('a', 'rallar.browser.rtc.signaling_diagnostics', {
    ...id,
    localSessionId: id.senderId,
    peerSessionId: recipient,
    signalType: 'Offer',
    offerId: 'private-offer',
    connectionGeneration: 2,
    kind: 'signal-transport',
    disposition: 'submission'
});
const admission = {
    fromPeerId: id.senderId,
    traceId: id.traceId,
    msgId: id.msgId,
    carrier: 'ws',
    typeId: 'rtc-signaling',
    kind: 'admission-outcome',
    outcome: 'committed',
    reason: 'admitted'
};
const closed = event('b', 'rallar.browser.closed', { connection: 'room', status: 'closed', disconnected: true });
const connected = event('b', 'rallar.browser.rtc.lifecycle', { kind: 'connected', status: { sessionId: recipient } });

it('correlates the destination admission even without a signal receipt or server observations', () => {
    const trace = computeRtcSignalingTrace({
        runId: 'run',
        timings: [],
        events: [offer, connected, event('b', 'rallar.browser.alm.inbound_diagnostics', admission), closed]
    });
    expect(trace.negotiations[0].offer.messages[0]).toMatchObject({
        outcome: 'submission',
        browser: { recipientAdmittedAtEpochMs: 21, recipientClosedAtEpochMs: 21 }
    });
    expect(JSON.stringify(trace)).not.toContain('private');
});

it('withholds another agent’s inbound admission and closure for a reused scope', () => {
    const trace = computeRtcSignalingTrace({
        runId: 'run',
        timings: [],
        events: [
            offer,
            connected,
            event('c', 'rallar.browser.alm.inbound_diagnostics', admission),
            event('b', 'rallar.browser.rtc.lifecycle', { kind: 'connected', status: { sessionId: 'replacement' } }),
            closed
        ]
    });
    expect(trace.negotiations[0].offer.messages[0]).toMatchObject({
        browser: { recipientAdmittedAtEpochMs: null, recipientClosedAtEpochMs: null }
    });
});

it('keeps an expired inbound offer separate from admission', () => {
    const trace = computeRtcSignalingTrace({
        runId: 'run',
        timings: [],
        events: [
            offer,
            connected,
            event('b', 'rallar.browser.alm.inbound_diagnostics', { ...admission, outcome: 'rejected', reason: 'expired' })
        ]
    });
    expect(trace.negotiations[0].offer.messages[0]).toMatchObject({
        browser: { recipientAdmittedAtEpochMs: null, recipientExpiredAtEpochMs: 21 }
    });
});
