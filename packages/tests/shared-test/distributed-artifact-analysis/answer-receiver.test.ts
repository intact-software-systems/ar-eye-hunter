import { expect, it } from 'vitest';

import { computeRtcSignalingTrace } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-signaling-trace.ts';

const pair = { localSessionId: 'private-a', peerSessionId: 'private-b' };
const answer = { senderId: pair.peerSessionId, msgId: 'private-response', traceId: 'private-trace' };

interface Source {
    readonly agentId?: string;
    readonly topic?: string;
}

function event(atEpochMs: number, data: object, { agentId = 'a', topic = 'rallar.browser.rtc.signaling_diagnostics' }: Source = {}) {
    return {
        status: 'parsed' as const,
        lineNumber: 1,
        value: {
            agentId,
            kind: 'rtc-diagnostic',
            status: 'diagnostic',
            atEpochMs,
            value: { kind: 'diagnostic', connection: 'convergenceRtc', topic, atEpochMs, payload: { data } }
        }
    };
}
function lifetime(action: string, at: number, value: string) {
    const identity = { peerConnectionId: { status: 'observed', value }, channelId: { status: 'unavailable', reason: 'not-applicable' } };
    return event(at, { ...pair, kind: 'native-lifetime', action, native: { identity } });
}

function trace(extra: ReturnType<typeof event>[], connection: string | null = 'convergenceRtc') {
    const transport = { kind: 'signal-transport', disposition: 'submission', offerId: 'private-offer' };
    const events = [
        lifetime('created', 1, 'private-old'),
        lifetime('retiring', 8, 'private-old'),
        lifetime('created', 8, 'private-active'),
        lifetime('retiring', 20, 'private-active'),
        event(10, {
            ...transport,
            ...pair,
            signalType: 'Offer',
            senderId: pair.localSessionId,
            msgId: 'private-request',
            traceId: 'private-request',
            connectionGeneration: 7
        }),
        event(15, {
            ...transport,
            ...answer,
            localSessionId: pair.peerSessionId,
            peerSessionId: pair.localSessionId,
            signalType: 'Answer',
            connectionGeneration: 2
        }, { agentId: 'b' }),
        event(23, {}, { agentId: 'a', topic: 'rallar.browser.cleanup.started' })
    ];
    return computeRtcSignalingTrace({
        runId: 'run',
        events: [...events.map((row) => ({ ...row, value: { ...row.value, value: { ...row.value.value, connection } } })), ...extra],
        timings: [{
            type: 'rallar.timing',
            component: 'rtc-signaling-relay',
            operation: 'local-send',
            status: 'ok',
            sessionId: pair.localSessionId,
            traceId: answer.traceId,
            durationMs: 2,
            atEpochMs: 25,
            details: { ...answer, sentCount: 1, recipientCount: 1 }
        }]
    });
}
it('identifies the offer receiver lifetime and cleanup without requiring an answer receipt', () => {
    const report = trace([]);
    expect(report.answerReceivers).toEqual([{
        negotiationIndex: 0,
        offerGeneration: 7,
        answerGeneration: 2,
        submittedAtEpochMs: 15,
        receiverAdmittedAtEpochMs: null,
        receiverConsumerReturnedAtEpochMs: null,
        receivedAtEpochMs: null,
        answererRetiringAtEpochMs: null,
        receiverCreatedAtEpochMs: 8,
        receiverRetiringAtEpochMs: 20,
        receiverCleanupAtEpochMs: 23,
        dequeuedAtEpochMs: null,
        socketSendObservedAtEpochMs: 25,
        publishedAtEpochMs: null,
        noLocalSocketCount: 0,
        outcome: 'socket-sent'
    }]);
    expect(JSON.stringify(report)).not.toContain('private-');
});
it('does not guess which overlapping receiver was active', () => {
    const report = trace([lifetime('created', 9, 'private-overlap')]);
    expect(report.answerReceivers).toMatchObject([{ receiverCreatedAtEpochMs: null, receiverRetiringAtEpochMs: null }]);
});

it('joins committed inbound admission only on the receiving agent and full message identity', () => {
    const diagnostic = 'rallar.browser.alm.inbound_diagnostics';
    const admission = {
        kind: 'admission-outcome',
        outcome: 'committed',
        reason: 'admitted',
        carrier: 'ws',
        typeId: 'rtc-signaling',
        fromPeerId: answer.senderId,
        msgId: answer.msgId,
        traceId: answer.traceId
    };
    const report = trace([
        event(16, admission, { agentId: 'b', topic: diagnostic }),
        event(17, { ...admission, traceId: 'other' }, { agentId: 'a', topic: diagnostic }),
        event(18, { ...admission, reason: 'duplicate' }, { agentId: 'a', topic: diagnostic }),
        event(19, admission, { agentId: 'a', topic: diagnostic })
    ]);
    expect(report.answerReceivers).toMatchObject([{ receiverAdmittedAtEpochMs: 19, receivedAtEpochMs: null }]);
});

it('requires an unambiguous sender before attributing a senderless consumer return', () => {
    const diagnostic = 'rallar.browser.alm.inbound_diagnostics';
    const identity = { carrier: 'ws', typeId: 'rtc-signaling', msgId: answer.msgId, traceId: answer.traceId };
    const admitted = { ...identity, kind: 'admission-outcome', outcome: 'committed', reason: 'admitted' };
    const events = [
        event(18, { ...admitted, fromPeerId: answer.senderId }, { agentId: 'a', topic: diagnostic }),
        event(20, { ...identity, kind: 'consumer-invocation', outcome: 'returned' }, { agentId: 'a', topic: diagnostic })
    ];
    expect(trace(events).answerReceivers).toMatchObject([{ receiverConsumerReturnedAtEpochMs: 20 }]);
    expect(trace([...events, event(18, { ...admitted, fromPeerId: 'other' }, { agentId: 'a', topic: diagnostic })]).answerReceivers)
        .toMatchObject([{ receiverConsumerReturnedAtEpochMs: null }]);
});

it('keeps cleanup and lifetimes scoped to the offering connection', () => {
    const wrong = event(3, {}, { agentId: 'a', topic: 'rallar.browser.cleanup.started' });
    const report = trace([wrong, lifetime('created', 9, 'private-cross')], 'otherRtc');
    expect(report.answerReceivers).toMatchObject([{ receiverCleanupAtEpochMs: 23, receiverRetiringAtEpochMs: 20 }]);
});

it('bridges a missing connection only through an unambiguous receiver session', () => {
    const cleanup = event(31, {}, { agentId: 'a', topic: 'rallar.browser.cleanup.started' });
    const lifecycle = event(3, { status: { sessionId: pair.localSessionId } }, { agentId: 'a', topic: 'rallar.browser.rtc.lifecycle' });
    expect(trace([cleanup], null).answerReceivers).toMatchObject([{ receiverCleanupAtEpochMs: null }]);
    expect(trace([cleanup, lifecycle], null).answerReceivers).toMatchObject([{ receiverCleanupAtEpochMs: 31, receiverRetiringAtEpochMs: 20 }]);
});

it('leaves cleanup and retirement unknown for conflicting session mappings', () => {
    const cleanup = event(31, {}, { agentId: 'a', topic: 'rallar.browser.cleanup.started' });
    const lifecycle = event(3, { status: { sessionId: pair.localSessionId } }, { agentId: 'a', topic: 'rallar.browser.rtc.lifecycle' });
    const conflicting = event(4, { status: { sessionId: pair.localSessionId } }, { agentId: 'a', topic: 'rallar.browser.rtc.lifecycle' });
    conflicting.value.value.connection = 'otherRtc';
    expect(trace([cleanup, lifecycle, conflicting], null).answerReceivers).toMatchObject([{ receiverCleanupAtEpochMs: null, receiverRetiringAtEpochMs: null }]);
});
