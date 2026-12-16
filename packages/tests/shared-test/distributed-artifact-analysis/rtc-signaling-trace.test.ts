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
