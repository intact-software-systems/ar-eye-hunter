import { expect, it } from 'vitest';

import { computeRtcSignalingTrace } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-signaling-trace.ts';
import type { ApiJsonObject } from '../../../shared/api/api-json-value.ts';

const id = { senderId: 'private-a', msgId: 'private:m', traceId: 'private-trace' };
const recipient = 'private-b';
const commit = { ...id, kind: 'commit-phases', typeId: 'rtc-signaling', commitOutcome: 'committed' };
const claim = {
    effectId: 'send:private%3Am:immediate:initial:0:private-tag',
    outcome: 'completed',
    payloadKind: 'send-prepared',
    startedAtMs: 12,
    durationMs: 3
};
const sender = 'rallar.browser.alm.outbound_diagnostics';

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
const drain = event('a', sender, { kind: 'effect-drain', claims: [claim] });
const closed = event('b', 'rallar.browser.closed', { connection: 'room', status: 'closed', disconnected: true });
const connected = event('b', 'rallar.browser.rtc.lifecycle', { kind: 'connected', status: { sessionId: recipient } });

it('correlates browser send work and destination admission even without a signal receipt or server observations', () => {
    const trace = computeRtcSignalingTrace({
        runId: 'run',
        timings: [],
        events: [drain, event('a', sender, commit), offer, connected, event('b', 'rallar.browser.alm.inbound_diagnostics', admission), closed]
    });
    expect(trace.negotiations[0].offer.messages[0]).toMatchObject({
        outcome: 'submission',
        browser: { completedSendEffects: [{ startedAtMs: 12, durationMs: 3 }], recipientAdmittedAtEpochMs: 21, recipientClosedAtEpochMs: 21 }
    });
    expect(JSON.stringify(trace)).not.toContain('private');
});

it('withholds ambiguous send effects, another agent’s inbound admission and closure for a reused scope', () => {
    const trace = computeRtcSignalingTrace({
        runId: 'run',
        timings: [],
        events: [
            offer,
            connected,
            event('a', sender, commit),
            event('a', sender, { ...commit, traceId: 'other' }),
            drain,
            event('c', 'rallar.browser.alm.inbound_diagnostics', admission),
            event('b', 'rallar.browser.rtc.lifecycle', { kind: 'connected', status: { sessionId: 'replacement' } }),
            closed
        ]
    });
    expect(trace.negotiations[0].offer.messages[0]).toMatchObject({
        browser: { completedSendEffects: [], recipientAdmittedAtEpochMs: null, recipientClosedAtEpochMs: null }
    });
});

it('keeps an expired inbound offer separate from admission and ignores send work on an unrelated agent', () => {
    const trace = computeRtcSignalingTrace({
        runId: 'run',
        timings: [],
        events: [
            offer,
            connected,
            event('other', sender, commit),
            event('other', sender, { kind: 'effect-drain', claims: [claim] }),
            event('b', 'rallar.browser.alm.inbound_diagnostics', { ...admission, outcome: 'rejected', reason: 'expired' })
        ]
    });
    expect(trace.negotiations[0].offer.messages[0]).toMatchObject({
        browser: { completedSendEffects: [], recipientAdmittedAtEpochMs: null, recipientExpiredAtEpochMs: 21 }
    });
});

it('does not treat an incomplete effect identity as evidence of completed work', () => {
    const invalid = { ...claim, effectId: 'send:private%3Am::::' };
    const trace = computeRtcSignalingTrace({
        runId: 'run',
        timings: [],
        events: [offer, event('a', sender, commit), event('a', sender, { kind: 'effect-drain', claims: [invalid] })]
    });
    expect(trace.negotiations[0].offer.messages[0]).toMatchObject({ browser: { completedSendEffects: [] } });
});
