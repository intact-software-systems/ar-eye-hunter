import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

import { writeDistributedRunArtifactAnalysis } from '../../../../apps/rallar-black-box/scripts/write-distributed-run-artifact-analysis.ts';
import { createDistributedRunSnapshot } from './distributed-artifact-files-fixture.ts';

const senderId = 'private-session-a';
const peer = 'private-session-b';
const id = { senderId, traceId: 'private-trace', msgId: 'private-message' };
const signal = { signalType: 'Offer', offerId: 'private-offer', connectionGeneration: 3 };
const outbound = { ...id, ...signal, localSessionId: senderId, peerSessionId: peer, kind: 'signal-transport' };
const inbound = { ...signal, localSessionId: peer, peerSessionId: senderId };
const timing = { type: 'rallar.timing', status: 'ok', atEpochMs: 103, durationMs: 2, traceId: id.traceId };
const relay = {
    ...timing,
    component: 'rtc-signaling-relay',
    operation: 'cluster-notice',
    sessionId: peer,
    details: { ...id, recipientCount: 0, sentCount: 0 }
};
const socket = {
    ...timing,
    component: 'ws-receipt',
    operation: 'business-socket-decision',
    wsReceipt: {
        ...id,
        kind: 'business-socket-decision',
        serverPeerId: 'server',
        connectionId: senderId,
        typeId: 'rtc-signaling',
        topicId: 'rtc-signaling',
        scopeDisposition: 'authorized',
        outcome: 'admitted'
    }
};

function diagnostic(agentId: string, data: object, topic = 'rallar.browser.rtc.signaling_diagnostics') {
    return { agentId, kind: 'rtc-diagnostic', status: 'diagnostic', atEpochMs: 110, value: { kind: 'diagnostic', topic, atEpochMs: 101, payload: { data } } };
}

async function readTrace(rows: readonly object[], timingRows: readonly object[]) {
    const artifactDir = await mkdtemp(join(tmpdir(), 'rtc-evidence-'));
    onTestFinished(async () => {
        await rm(artifactDir, { recursive: true, force: true });
    });
    const run = createDistributedRunSnapshot({ distributedRunId: 'dist', controlRunId: 'run', state: 'failed', agentIds: ['a', 'b'] });
    await writeFile(join(artifactDir, 'distributed-run.json'), JSON.stringify(run));
    await writeFile(join(artifactDir, 'events.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n'));
    const apiJournal = join(artifactDir, 'api-journal.log');
    await writeFile(apiJournal, timingRows.map((row) => 'host api[123]: ' + JSON.stringify(row)).join('\n'));
    const outDir = join(artifactDir, 'analysis');
    await writeDistributedRunArtifactAnalysis({ artifactDir, outDir, generatedAtEpochMs: 200, apiJournal });
    const text = await readFile(join(outDir, 'rtc-signaling.json'), 'utf8');
    expect(text).not.toContain('private-');
    return JSON.parse(text);
}

it('links both directions to the same negotiation, keeping cluster publication separate from browser receipt', async () => {
    const answer = { ...outbound, ...inbound, senderId: peer, signalType: 'Answer', msgId: 'private-answer' };
    const report = await readTrace([
        diagnostic('a', { ...outbound, disposition: 'submission', sdp: 'private-sdp' }),
        diagnostic('a', { ...outbound, disposition: 'admission', admission: 'admitted' }),
        diagnostic('b', { ...outbound, ...inbound, disposition: 'receipt' }),
        diagnostic('b', { ...inbound, kind: 'service-signal-route', disposition: 'reuse-selected' }),
        diagnostic('b', { ...inbound, kind: 'native-signal-decision', disposition: 'remote-description-returned' }),
        diagnostic('b', { ...answer, disposition: 'submission' }),
        diagnostic('a', { ...answer, localSessionId: senderId, peerSessionId: peer, disposition: 'receipt' })
    ], [relay, socket]);
    expect(report.negotiations).toMatchObject([{
        offerer: 'a',
        answerer: 'b',
        offer: {
            messages: [{
                transport: [{ stage: 'submission' }, { stage: 'admitted' }, { stage: 'receipt' }],
                server: [{ stage: 'cluster-notice', sentCount: 0 }, { stage: 'admitted' }]
            }],
            decisions: [{ stage: 'reuse-selected' }, { stage: 'remote-description-returned' }]
        },
        answer: { messages: [{ transport: [{ stage: 'submission' }, { stage: 'receipt' }], server: [] }] }
    }]);
});

it('retains repeated attempts and leaves the gap visible for a missing destination and unrelated API rows', async () => {
    const report = await readTrace([
        diagnostic('a', { ...outbound, disposition: 'submission' }),
        diagnostic('a', { ...outbound, disposition: 'admission', admission: 'deferred' }),
        diagnostic('a', { ...outbound, disposition: 'submission' }),
        diagnostic('a', { ...outbound, disposition: 'submission-error' })
    ], [{ ...relay, sessionId: 'wrong' }, { ...relay, traceId: 'other' }, { ...socket, wsReceipt: { ...socket.wsReceipt, msgId: 'other' } }]);
    expect(report.negotiations).toMatchObject([{
        offerer: 'a',
        answerer: null,
        offer: {
            messages: [{ transport: [{ stage: 'submission' }, { stage: 'deferred' }, { stage: 'submission' }, { stage: 'submission-error' }], server: [] }],
            decisions: []
        }
    }]);
});

it('reports peer creation without an observed offer and pairs sessions using the recorded lifecycle', async () => {
    const topic = 'rallar.browser.rtc.lifecycle';
    const report = await readTrace([
        diagnostic('a', { kind: 'peer-created', peerId: peer, status: { sessionId: senderId } }, topic),
        diagnostic('b', { kind: 'peer-created', peerId: senderId, status: { sessionId: peer } }, topic)
    ], []);
    expect(report).toMatchObject({ negotiations: [], pairsWithoutSignals: [['a', 'b']], availableServerRows: 0, matchedServerRows: 0, malformedRows: 0 });
});

it('does not attribute a server decision to a reused message key or a mismatched trace', async () => {
    const submitted = { ...outbound, disposition: 'submission' };
    const report = await readTrace([
        diagnostic('a', submitted),
        diagnostic('a', { ...submitted, offerId: 'another-offer' }),
        diagnostic('a', { ...submitted, offerId: 'third-offer', msgId: 'another-message' })
    ], [socket, relay, { ...socket, traceId: 'other', wsReceipt: { ...socket.wsReceipt, msgId: 'another-message' } }]);
    expect(report).toMatchObject({ ambiguousMessages: 1, availableServerRows: 2, matchedServerRows: 0 });
});

it('keeps local layout version and distinguishes native application from a policy retry', async () => {
    const report = await readTrace([
        diagnostic('b', { kind: 'layoutAccepted', identity: { version: 7 } }, 'rallar.browser.formation.layout'),
        diagnostic('b', { ...inbound, kind: 'service-signal-route', disposition: 'policy-retry' }),
        diagnostic('b', { ...inbound, kind: 'native-signal-decision', disposition: 'application-threw' })
    ], []);
    expect(report.negotiations[0].offer.decisions).toMatchObject([
        { stage: 'policy-retry', layoutVersion: 7, source: 'service-signal-route' },
        { stage: 'application-threw', layoutVersion: 7, source: 'native-signal-decision' }
    ]);
});

it('distinguishes caller release from native application and rejects unrelated dispositions', async () => {
    const caller = { ...inbound, kind: 'signal-caller-release' };
    const report = await readTrace([
        diagnostic('b', { ...inbound, kind: 'native-signal-decision', disposition: 'application-returned' }),
        diagnostic('b', { ...caller, disposition: 'application-returned' }),
        diagnostic('b', { ...caller, disposition: 'lifetime-retired' }),
        diagnostic('b', { ...caller, disposition: 'application-threw' }),
        diagnostic('b', { ...caller, disposition: 'policy-retry' })
    ], []);
    expect(report.negotiations[0].offer.decisions).toMatchObject([
        { source: 'native-signal-decision', stage: 'application-returned' },
        { source: 'signal-caller-release', stage: 'application-returned' },
        { source: 'signal-caller-release', stage: 'lifetime-retired' },
        { source: 'signal-caller-release', stage: 'application-threw' }
    ]);
});

it('accounts for individual ICE messages by sender, generation and envelope without inventing an offer', async () => {
    const candidate = { ...outbound, offerId: undefined, signalType: 'IceCandidate', disposition: 'submission' };
    const report = await readTrace([
        diagnostic('a', { kind: 'peer-created', peerId: peer, status: { sessionId: senderId } }, 'rallar.browser.rtc.lifecycle'),
        diagnostic('a', candidate),
        diagnostic('a', { ...candidate, msgId: 'other' }),
        diagnostic('b', { ...candidate, localSessionId: peer, peerSessionId: senderId, disposition: 'receipt' })
    ], [socket, relay]);
    expect(report.negotiations).toEqual([]);
    expect(report.pairsWithoutSignals).toEqual([]);
    expect(report.iceCandidates).toMatchObject([
        { sender: 'a', recipient: 'b', generation: 3, outcome: 'received', server: [{ stage: 'admitted' }, { stage: 'cluster-notice' }] },
        { sender: 'a', recipient: 'b', generation: 3, outcome: 'submission' }
    ]);
});

it('does not mistake an ineligible bystander or publication for delivery, and separates queue from relay latency', async () => {
    const queue = {
        ...timing,
        component: 'rtc-signaling-queue',
        operation: 'dequeued',
        details: { senderId, msgId: id.msgId, publisherId: 'one', queueAgeMs: 220, expiresAtMs: 27000 }
    };
    const receiver = {
        ...relay,
        component: 'rtc-signaling-receiver',
        operation: 'ineligible',
        details: { senderId, msgId: id.msgId, publisherId: 'one', receiverId: 'two', sentCount: 0 }
    };
    const report = await readTrace([diagnostic('a', { ...outbound, disposition: 'submission' })], [queue, relay, receiver, {
        ...receiver,
        operation: 'local-send',
        details: { ...receiver.details, receiverId: 'three', sentCount: 1, socketGenerationStartedAtEpochMs: 95 }
    }]);
    expect(report.negotiations[0].offer.messages[0]).toMatchObject({
        outcome: 'socket-sent',
        server: [{ stage: 'dequeued', queueAgeMs: 220 }, { stage: 'cluster-notice', durationMs: 2 }, { stage: 'ineligible' }, {
            stage: 'local-send',
            socketGenerationStartedAtEpochMs: 95
        }]
    });
});

it('reports receiver expiry after publication unless a sibling sent or the browser received', async () => {
    const submitted = diagnostic('a', { ...outbound, disposition: 'submission' });
    const expired = {
        ...relay,
        component: 'rtc-signaling-receiver',
        operation: 'expired-on-receipt',
        details: { senderId, msgId: id.msgId, publisherId: 'one', receiverId: 'two', sentCount: 0 }
    };
    const sibling = { ...expired, details: { ...expired.details, receiverId: 'three' } };
    const both = await readTrace([submitted], [relay, expired, sibling]);
    expect(both.summary.Offer.outcomes).toEqual({ 'expired-on-receipt': 1 });
    const sent = await readTrace([submitted], [relay, expired, {
        ...sibling,
        operation: 'local-send',
        details: { ...sibling.details, sentCount: 1, socketGenerationStartedAtEpochMs: 95 }
    }]);
    expect(sent.summary.Offer.outcomes).toEqual({ 'socket-sent': 1 });
    const received = await readTrace([submitted, diagnostic('b', { ...outbound, ...inbound, disposition: 'receipt' })], [relay, expired]);
    expect(received.summary.Offer.outcomes).toEqual({ received: 1 });
});

it('distinguishes explicit queue expiry from incomplete evidence after server admission', async () => {
    const queue = {
        ...timing,
        component: 'rtc-signaling-queue',
        operation: 'expired',
        details: { senderId, msgId: id.msgId, publisherId: 'one', queueAgeMs: 220, expiresAtMs: 101 }
    };
    const event = diagnostic('a', { ...outbound, disposition: 'submission' });
    const gap = await readTrace([event], [socket]);
    const expired = await readTrace([event], [socket, queue]);
    expect(gap.negotiations[0].offer.messages[0].outcome).toBe('admitted-without-dispatch');
    expect(expired.negotiations[0].offer.messages[0].outcome).toBe('expired');
});

it('counts messages once per signal type and measures dequeue and relay times separately from browser clocks', async () => {
    const candidate = { ...outbound, offerId: undefined, signalType: 'IceCandidate', disposition: 'submission' };
    const queue = {
        ...timing,
        component: 'rtc-signaling-queue',
        operation: 'dequeued',
        details: { senderId, msgId: id.msgId, publisherId: 'one', queueAgeMs: 45, expiresAtMs: 30000 }
    };
    const report = await readTrace([
        diagnostic('a', candidate),
        diagnostic('a', { ...candidate, disposition: 'admission', admission: 'admitted' }),
        diagnostic('a', { ...candidate, msgId: 'another' })
    ], [queue, relay]);
    expect(report.summary.IceCandidate).toMatchObject({
        messages: 2,
        outcomes: { 'cluster-notice': 1, submission: 1 },
        dequeueAgeMs: { measured: 1, median: 45, p95: 45, max: 45 },
        relayDurationMs: { measured: 1, median: 2, p95: 2, max: 2 }
    });
    expect(report.summary.Offer.dequeueAgeMs).toMatchObject({ measured: 0, median: null });
});

it('tracks observed outstanding envelopes per replica in event time and flags dequeues without a captured enqueue', async () => {
    const submitted = { ...outbound, disposition: 'submission' };
    const queue = (atEpochMs: number, operation: string, msgId: string, publisherId = 'one') => ({
        ...timing,
        atEpochMs,
        component: 'rtc-signaling-queue',
        operation,
        details: { senderId, msgId, publisherId, queueAgeMs: 5, expiresAtMs: 30000 }
    });
    const batch = {
        type: 'rallar.timing',
        component: 'ws-volatile-worker',
        operation: 'effect-drain',
        status: 'ok',
        atEpochMs: 1050,
        durationMs: 40,
        details: {
            publisherId: 'one',
            claimedCount: 4,
            completedCount: 3,
            rescheduledCount: 1,
            rejectedCount: 0,
            signalDispatches: 1,
            otherDispatches: 2,
            selectionDurationMs: 1,
            claimDurationMs: 2,
            runDurationMs: 33,
            releaseDurationMs: 3,
            queueWaitMs: 90,
            deferredCount: 2,
            workerId: 'private-worker'
        }
    };
    const report = await readTrace([id.msgId, 'other', 'last'].map((msgId) => diagnostic('a', { ...submitted, msgId })), [
        batch,
        { ...batch, atEpochMs: 1120 },
        { ...batch, details: { ...batch.details, claimedCount: -1 } },
        queue(1001, 'dequeued', id.msgId),
        queue(7, 'queued', id.msgId),
        queue(90, 'queued', 'other'),
        queue(90, 'queued', 'other'),
        queue(1002, 'dequeued', 'last', 'two'),
        queue(31000, 'expired-unclaimed', 'other')
    ]);
    expect(report.matchedServerRows).toBe(6);
    expect(report.availableServerRows).toBe(6);
    expect(JSON.stringify(report)).not.toContain('private-worker');
    expect(report.observedQueue).toMatchObject([
        {
            publisher: 1,
            worker: {
                batches: 2,
                busyMs: 80,
                runMs: 66,
                claimed: 8,
                signalDispatches: 2,
                otherDispatches: 4,
                peakDeferred: 2,
                peakQueueWaitMs: 90
            },
            peakOutstanding: 2,
            unmatchedDequeues: 0,
            seconds: [{ epochSecond: 0, dequeued: 0, outstanding: 2 }, { epochSecond: 1, dequeued: 1, outstanding: 1 }, {
                epochSecond: 31,
                dequeued: 0,
                outstanding: 0
            }]
        },
        { publisher: 2, worker: null, peakOutstanding: 0, unmatchedDequeues: 1, seconds: [{ epochSecond: 1, dequeued: 1, outstanding: 0 }] }
    ]);
});
