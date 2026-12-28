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
    operation: 'link-send',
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

function diagnostic(
    agentId: string,
    data: object,
    { topic = 'rallar.browser.rtc.signaling_diagnostics', atEpochMs = 101 }: { topic?: string; atEpochMs?: number; } = {}
) {
    return { agentId, kind: 'rtc-diagnostic', status: 'diagnostic', atEpochMs: 110, value: { kind: 'diagnostic', topic, atEpochMs, payload: { data } } };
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
                server: [{ stage: 'link-send', sentCount: 0 }, { stage: 'admitted' }]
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
        diagnostic('a', { kind: 'peer-created', peerId: peer, status: { sessionId: senderId } }, { topic }),
        diagnostic('b', { kind: 'peer-created', peerId: senderId, status: { sessionId: peer } }, { topic })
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
        diagnostic('b', { kind: 'layoutAccepted', identity: { version: 7 } }, { topic: 'rallar.browser.formation.layout' }),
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
        diagnostic('a', { kind: 'peer-created', peerId: peer, status: { sessionId: senderId } }, { topic: 'rallar.browser.rtc.lifecycle' }),
        diagnostic('a', candidate),
        diagnostic('a', { ...candidate, msgId: 'other' }),
        diagnostic('b', { ...candidate, localSessionId: peer, peerSessionId: senderId, disposition: 'receipt' })
    ], [socket, relay]);
    expect(report.negotiations).toEqual([]);
    expect(report.pairsWithoutSignals).toEqual([]);
    expect(report.iceCandidates).toMatchObject([
        { sender: 'a', recipient: 'b', generation: 3, outcome: 'received', server: [{ stage: 'admitted' }, { stage: 'link-send' }] },
        { sender: 'a', recipient: 'b', generation: 3, outcome: 'submission' }
    ]);
});

it('does not mistake an ineligible bystander or forwarded signal for delivery', async () => {
    const receiver = {
        ...relay,
        component: 'rtc-signaling-receiver',
        operation: 'ineligible',
        details: { senderId, msgId: id.msgId, publisherId: 'one', receiverId: 'two', sentCount: 0 }
    };
    const report = await readTrace([diagnostic('a', { ...outbound, disposition: 'submission' })], [relay, receiver, {
        ...receiver,
        operation: 'local-send',
        details: { ...receiver.details, receiverId: 'three', sentCount: 1, socketGenerationStartedAtEpochMs: 95 }
    }]);
    expect(report.negotiations[0].offer.messages[0]).toMatchObject({
        outcome: 'socket-sent',
        server: [{ stage: 'link-send', durationMs: 2 }, { stage: 'ineligible' }, {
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

it('distinguishes an expiry before delivery from incomplete evidence after server admission', async () => {
    const event = diagnostic('a', { ...outbound, disposition: 'submission' });
    const gap = await readTrace([event], [socket]);
    const expired = await readTrace([event], [socket, { ...relay, operation: 'expired-before-dispatch' }]);
    expect(gap.negotiations[0].offer.messages[0].outcome).toBe('admitted-without-dispatch');
    expect(expired.negotiations[0].offer.messages[0].outcome).toBe('expired-before-dispatch');
});

it('counts messages once per signal type and measures relay times separately from browser clocks', async () => {
    const candidate = { ...outbound, offerId: undefined, signalType: 'IceCandidate', disposition: 'submission' };
    const report = await readTrace([
        diagnostic('a', candidate),
        diagnostic('a', { ...candidate, disposition: 'admission', admission: 'admitted' }),
        diagnostic('a', { ...candidate, msgId: 'another' })
    ], [relay]);
    expect(report.summary.IceCandidate).toMatchObject({
        messages: 2,
        outcomes: { 'link-send': 1, submission: 1 },
        relayDurationMs: { measured: 1, median: 2, p95: 2, max: 2 }
    });
    expect(report.summary.Offer.relayDurationMs).toMatchObject({ measured: 0, median: null });
});

it('measures each relay attempt, and the socket writes among them, and counts the envelope once', async () => {
    const local = { ...relay, operation: 'local-send', durationMs: 7, details: { ...relay.details, recipientCount: 1, sentCount: 1, socketSendMs: 7 } };
    const report = await readTrace([diagnostic('a', { ...outbound, disposition: 'submission' })], [
        { ...relay, operation: 'undelivered', durationMs: 0 },
        local,
        // No hand-over is a failed local send.
        { ...local, status: 'error' },
        { ...relay, durationMs: 10, details: { ...relay.details, sdp: 'private-sdp' } }
    ]);
    expect(report.negotiations[0].offer.messages[0].server).toMatchObject([
        { stage: 'undelivered' },
        { stage: 'local-send', socketSendMs: 7 },
        { stage: 'link-send' }
    ]);
    expect(report.summary.Offer).toEqual({
        messages: 1,
        outcomes: { 'socket-sent': 1 },
        relayDurationMs: { measured: 3, median: 7, p95: 10, max: 10 },
        socketSendMs: { measured: 1, median: 7, p95: 7, max: 7 },
        localSends: 1
    });
});

function nativeIdentity(value: string) {
    return { peerConnectionId: { status: 'observed', value }, channelId: { status: 'unavailable', reason: 'not-applicable' } };
}

const answerSubmission = {
    ...outbound,
    ...inbound,
    signalType: 'Answer',
    senderId: peer,
    disposition: 'submission',
    connectionGeneration: 9
};
const receipt = { ...answerSubmission, localSessionId: senderId, peerSessionId: peer, disposition: 'receipt' };
const description = {
    ...inbound,
    kind: 'native-signal-decision',
    disposition: 'local-answer-description-returned',
    capturedPeerConnection: true,
    currentPeerConnection: true,
    nativeIdentity: nativeIdentity('private-pc')
};
const timeout = {
    peerId: senderId,
    stage: 'establishment-timeout',
    setupId: { status: 'observed', value: 'private-setup' },
    setup: { phase: 'in-flight', startedAtEpochMs: 10, peerId: senderId },
    native: { identity: nativeIdentity('private-pc') },
    watchStartedAtEpochMs: 11,
    watchTimedOutAtEpochMs: 30011,
    removalDisposition: 'original-removed'
};
const timeoutEvent = { kind: 'service-peer-observation', localSessionId: peer, peerSessionId: senderId, service: timeout };
const answerRows = [
    diagnostic('b', description, { atEpochMs: 19 }),
    diagnostic('b', answerSubmission, { atEpochMs: 20 }),
    diagnostic('a', receipt, { atEpochMs: 36011 }),
    diagnostic('b', timeoutEvent, { atEpochMs: 30014 })
];

it('links an answer to the exact native attempt that timed out and retired before receipt', async () => {
    const retirement = { ...timeoutEvent, service: undefined, kind: 'native-lifetime', action: 'retiring', native: timeout.native };
    const replacement = { ...timeout, native: { identity: nativeIdentity('private-replacement') }, watchTimedOutAtEpochMs: 36000 };
    const report = await readTrace([
        ...answerRows,
        diagnostic('b', { ...timeoutEvent, service: replacement }),
        diagnostic('b', retirement, { atEpochMs: 30013 }),
        diagnostic(
            'a',
            {
                ...description,
                localSessionId: senderId,
                peerSessionId: peer,
                signalType: 'Answer',
                disposition: 'remote-description-returned',
                nativeIdentity: nativeIdentity('private-receiver')
            },
            { atEpochMs: 36015 }
        )
    ], []);
    expect(report.negotiations[0].answerTiming).toMatchObject({
        generation: 9,
        submittedAtEpochMs: 20,
        receivedAtEpochMs: 36011,
        transportMs: 35991,
        answerer: {
            descriptionAtEpochMs: 19,
            startedAtEpochMs: 10,
            timedOutAtEpochMs: 30011,
            removalDisposition: 'original-removed',
            retiringAtEpochMs: 30013
        },
        offerer: { descriptionAtEpochMs: 36015, timedOutAtEpochMs: null },
        receiptMinusAnswererTimeoutMs: 6000,
        receiptMinusAnswererRetirementMs: 5998,
        applicationMinusAnswererRetirementMs: 6002,
        receiptToApplicationMs: 4
    });
});

it('preserves unknowns for missing or ambiguous attempts, messages and generation mismatches', async () => {
    const ambiguous = await readTrace([...answerRows, diagnostic('b', description)], []);
    expect(ambiguous.negotiations[0].answerTiming).toMatchObject({ answerer: null, receiptMinusAnswererTimeoutMs: null });
    const mismatch = await readTrace([diagnostic('b', answerSubmission), diagnostic('a', { ...receipt, connectionGeneration: 10 })], []);
    expect(mismatch.negotiations[0].answerTiming).toBeNull();
    const duplicate = await readTrace([...answerRows, diagnostic('b', { ...answerSubmission, msgId: 'different' })], []);
    expect(duplicate.negotiations[0].answerTiming).toBeNull();
});

it('ignores channel retirement and mismatched setup evidence, including service fields injected into lifetime samples', async () => {
    const channel = { ...timeout.native.identity, channelId: { status: 'observed', value: 'private-channel' } };
    const retire = { ...timeoutEvent, kind: 'native-lifetime', action: 'retiring' };
    const report = await readTrace([
        ...answerRows.slice(0, 3),
        diagnostic('b', { ...retire, native: { identity: channel } }, { atEpochMs: 40 }),
        diagnostic('b', { ...retire, native: timeout.native }, { atEpochMs: 30014 })
    ], []);
    expect(report.negotiations[0].answerTiming.answerer).toMatchObject({ retiringAtEpochMs: 30014, timedOutAtEpochMs: null });
    const conflict = { ...timeout, setupId: { status: 'observed', value: 'another' } };
    const other = await readTrace([...answerRows, diagnostic('b', { ...timeoutEvent, service: conflict })], []);
    expect(other.negotiations[0].answerTiming.answerer).toBeNull();
});

it('uses the observation clock when diagnostic publication lags the native operation', async () => {
    const report = await readTrace([
        diagnostic('b', { ...description, atEpochMs: 19 }, { atEpochMs: 20 }),
        diagnostic('b', { ...answerSubmission, atEpochMs: 20 }, { atEpochMs: 21 }),
        diagnostic('a', { ...receipt, atEpochMs: 25 }, { atEpochMs: 27 })
    ], []);
    expect(report.negotiations[0].answerTiming).toMatchObject({
        answerer: { descriptionAtEpochMs: 19 },
        submittedAtEpochMs: 20,
        receivedAtEpochMs: 25,
        transportMs: 5
    });
});

it('rejects descriptions on the wrong side of their own endpoint transport and setup times', async () => {
    const application = { ...description, localSessionId: senderId, peerSessionId: peer, signalType: 'Answer', disposition: 'remote-description-returned' };
    const evidence = [
        diagnostic('b', answerSubmission, { atEpochMs: 20 }),
        diagnostic('a', receipt, { atEpochMs: 100 }),
        diagnostic('a', application, { atEpochMs: 35 }),
        diagnostic(
            'b',
            {
                ...timeoutEvent,
                service: { ...timeout, setup: { ...timeout.setup, startedAtEpochMs: 55 }, watchStartedAtEpochMs: 55, watchTimedOutAtEpochMs: 88 }
            },
            { atEpochMs: 88 }
        )
    ];
    for (const atEpochMs of [19, 56]) {
        const report = await readTrace([...evidence, diagnostic('b', description, { atEpochMs })], []);
        expect(report.negotiations[0].answerTiming).toMatchObject({
            answerer: null,
            offerer: null,
            receiptToApplicationMs: null,
            receiptMinusAnswererTimeoutMs: null
        });
    }
});

function generationRows(offerId: string, at: number, generation: number) {
    const offer = { ...outbound, offerId, msgId: 'offer-' + offerId, disposition: 'submission', connectionGeneration: at < 20 ? 1 : 2 };
    const response = { offerId, msgId: 'answer-' + offerId, connectionGeneration: generation };
    return [
        diagnostic('a', offer, { atEpochMs: at - 3 }),
        diagnostic('b', { ...inbound, offerId, kind: 'service-signal-route', disposition: 'reuse-selected' }, { atEpochMs: at - 2 }),
        diagnostic('b', { ...description, offerId, nativeIdentity: nativeIdentity('pc-' + generation) }, { atEpochMs: at - 1 }),
        diagnostic('b', { ...answerSubmission, ...response }, { atEpochMs: at }),
        diagnostic('a', { ...receipt, ...response }, { atEpochMs: at + 5 }),
        diagnostic(
            'a',
            {
                ...description,
                ...response,
                signalType: 'Answer',
                localSessionId: senderId,
                peerSessionId: peer,
                disposition: 'remote-description-returned',
                nativeIdentity: nativeIdentity('receiver-' + offer.connectionGeneration)
            },
            { atEpochMs: at + 6 }
        )
    ];
}

function established(local: string, remote: string, connection: string) {
    const service = {
        ...timeout,
        stage: 'setup-established',
        peerId: remote,
        native: { identity: nativeIdentity(connection) },
        setup: { startedAtEpochMs: 5, establishedAtEpochMs: 40, peerId: remote }
    };
    return diagnostic(local === senderId ? 'a' : 'b', { ...timeoutEvent, localSessionId: local, peerSessionId: remote, service }, { atEpochMs: 40 });
}

const retryEvidence = [
    ...generationRows('retry', 20, 9),
    ...generationRows('first', 10, 9),
    diagnostic(
        'b',
        { ...timeoutEvent, service: undefined, kind: 'native-lifetime', action: 'retiring', native: { identity: nativeIdentity('pc-9') } },
        { atEpochMs: 22 }
    ),
    established(senderId, peer, 'receiver-2')
];

it('credits establishment to the replacement generation instead of the late answer applied to the same receiver', async () => {
    const report = await readTrace([...retryEvidence, ...generationRows('new', 30, 12), established(peer, senderId, 'pc-12')], []);
    expect(report.endpointGenerations).toMatchObject([
        {
            negotiationIndex: 0,
            offerGeneration: 2,
            answerGeneration: 9,
            previousNegotiationIndex: 1,
            answerGenerationChange: 'same',
            reuseSelected: true,
            remainingAtSubmissionMs: 2,
            appliedAtEpochMs: 26,
            replacementNegotiationIndex: 2,
            establishment: 'replaced'
        },
        { previousNegotiationIndex: null, answerGenerationChange: null },
        { previousNegotiationIndex: 0, answerGenerationChange: 'different', establishment: 'both' }
    ]);
});

it('withholds attribution for tied competing applications and for an answer applied after retirement', async () => {
    const late = await readTrace(retryEvidence, []);
    expect(late.endpointGenerations[0].establishment).toBe('retired-before-application');
    const report = await readTrace(
        [...retryEvidence, ...generationRows('new', 30, 12), ...generationRows('tie', 30, 13), established(peer, senderId, 'pc-12')],
        []
    );
    expect(report.endpointGenerations[0]).toMatchObject({ establishment: 'ambiguous', replacementNegotiationIndex: null });
    expect(report.endpointGenerations[2]).toMatchObject({ establishment: 'ambiguous', previousNegotiationIndex: null });
});

it('withholds establishment on conflicting offer generations even when both native lifetimes established', async () => {
    const report = await readTrace([
        ...generationRows('new', 30, 12),
        diagnostic('b', { ...outbound, ...inbound, disposition: 'receipt', connectionGeneration: 44, offerId: 'new', msgId: 'offer-new' }, { atEpochMs: 28 }),
        established(peer, senderId, 'pc-12'),
        established(senderId, peer, 'receiver-2')
    ], []);
    expect(report.endpointGenerations[0]).toMatchObject({ offerGeneration: null, establishment: 'ambiguous' });
});

it('does not credit the same answering setup to an earlier receiver when a retry reused it before establishment', async () => {
    const report = await readTrace([
        ...generationRows('first', 10, 9),
        ...generationRows('retry', 20, 9),
        established(peer, senderId, 'pc-9'),
        established(senderId, peer, 'receiver-1'),
        established(senderId, peer, 'receiver-2')
    ], []);
    expect(report.endpointGenerations.map((row: { establishment: string; }) => row.establishment)).toEqual(['ambiguous', 'both']);
});

interface CandidateStage {
    readonly agent: 'a' | 'b';
    readonly connection: string;
    readonly stage: string;
    readonly atEpochMs: number;
}
function candidateStage({ agent, connection, stage, atEpochMs }: CandidateStage) {
    return diagnostic(agent, {
        kind: 'native-candidate-application',
        signalType: 'IceCandidate',
        localSessionId: agent === 'a' ? senderId : peer,
        peerSessionId: agent === 'a' ? peer : senderId,
        atEpochMs,
        candidate: {
            operationOrdinal: 2,
            applicationOrdinal: 0,
            stage,
            source: agent === 'a' ? 'direct' : 'queue-drain',
            currentPeerConnection: stage !== 'rejected',
            identity: nativeIdentity(connection),
            dataIceFragmentComparison: 'unknown',
            error: 'private-error'
        }
    });
}

it('separates generation receipts from native ICE stages on the two local lifetimes across a replacement', async () => {
    const ice = { ...outbound, signalType: 'IceCandidate', disposition: 'receipt' };
    const report = await readTrace([
        ...retryEvidence,
        ...generationRows('new', 30, 12),
        diagnostic('b', { ...ice, localSessionId: peer, peerSessionId: senderId, connectionGeneration: 2 }, { atEpochMs: 18 }),
        diagnostic('a', { ...ice, msgId: 'private-new', senderId: peer, connectionGeneration: 12 }, { atEpochMs: 37 }),
        candidateStage({ agent: 'a', connection: 'receiver-2', stage: 'returned', atEpochMs: 38 }),
        candidateStage({ agent: 'a', connection: 'receiver-2', stage: 'submitted', atEpochMs: 37 }),
        candidateStage({ agent: 'b', connection: 'pc-9', stage: 'rejected', atEpochMs: 23 }),
        candidateStage({ agent: 'b', connection: 'pc-12', stage: 'submitted', atEpochMs: 32 }),
        candidateStage({ agent: 'b', connection: 'pc-12', stage: 'private-invalid', atEpochMs: 33 }),
        candidateStage({ agent: 'a', connection: 'pc-12', stage: 'returned', atEpochMs: 34 })
    ], []);
    const [previous, , replacement] = report.iceApplications;
    expect(replacement).toMatchObject({
        negotiationIndex: 2,
        offerer: {
            localGeneration: 2,
            remoteGeneration: 12,
            receiptsAtEpochMs: [37],
            applications: [
                { atEpochMs: 37, stage: 'submitted', source: 'direct', operationOrdinal: 2, applicationOrdinal: 0 },
                { atEpochMs: 38, stage: 'returned', dataIceFragmentComparison: 'unknown', currentPeerConnection: true }
            ]
        },
        answerer: {
            localGeneration: 12,
            remoteGeneration: 2,
            receiptsAtEpochMs: [18],
            applications: [{ atEpochMs: 32, stage: 'submitted', source: 'queue-drain' }]
        }
    });
    expect(previous.offerer.receiptsAtEpochMs).toEqual([]);
    expect(previous.offerer.applications).toEqual(replacement.offerer.applications);
    expect(previous.answerer.applications).toMatchObject([{ stage: 'rejected', currentPeerConnection: false }]);
});

it('leaves ICE evidence unknown on a duplicated native description', async () => {
    const rows = generationRows('new', 30, 12);
    const report = await readTrace([...rows, rows[2], candidateStage({ agent: 'b', connection: 'pc-12', stage: 'returned', atEpochMs: 34 })], []);
    expect(report.iceApplications).toMatchObject([{ answerer: null, offerer: { applications: [] } }]);
});

it('reports first observed ICE and DTLS connectivity only for the matching native connection', async () => {
    interface State {
        readonly id: string;
        readonly atEpochMs: number;
        readonly ice: string;
        readonly dtls: string;
    }
    function state({ id, atEpochMs, ice, dtls }: State) {
        const observed = (value: string) => ({ status: 'observed', value });
        return diagnostic('b', {
            ...inbound,
            kind: 'native-state',
            atEpochMs,
            native: {
                identity: nativeIdentity(id),
                state: { iceConnectionState: observed(ice), dtlsState: observed(dtls) }
            }
        });
    }
    const report = await readTrace([
        ...generationRows('new', 30, 12),
        state({ id: 'pc-9', atEpochMs: 20, ice: 'connected', dtls: 'connected' }),
        state({ id: 'pc-12', atEpochMs: 33, ice: 'connected', dtls: 'connected' }),
        state({ id: 'pc-12', atEpochMs: 32, ice: 'completed', dtls: 'connecting' }),
        state({ id: 'pc-12', atEpochMs: 31, ice: 'checking', dtls: 'new' })
    ], []);
    expect(report.iceApplications).toMatchObject([{
        answerer: { iceConnectedAtEpochMs: 32, dtlsConnectedAtEpochMs: 33 },
        offerer: { iceConnectedAtEpochMs: null, dtlsConnectedAtEpochMs: null }
    }]);
});
