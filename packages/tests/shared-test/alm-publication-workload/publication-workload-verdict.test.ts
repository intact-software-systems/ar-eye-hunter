import { describe, expect, it } from 'vitest';

import { computePublicationWorkloadLostSequenceNumbers } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/compute-publication-workload-lost-frame-count.ts';
import type { PublicationWorkloadIncompleteVerdict } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-incomplete-verdict.ts';
import {
    computePublicationWorkloadVerdict,
    type PublicationWorkloadJudgedVerdict,
    type PublicationWorkloadVerdictInput
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import { toPublicationWorkloadVerdictMarkdown } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/to-publication-workload-verdict-markdown.ts';
import { toControlArtifactOverflowRow } from '@shared-test/rallar-bb-test/control/control-artifact-overflow.ts';
import { decodeJsonValue, decodeRecord } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import type { RallarBlackBoxTestAlmUsage } from '@shared-test/rallar-bb-test/runtime/runtime-stats-contracts.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import { AL_CONGESTION_EPISODE_BOUNDS_MS } from '@shared/alm/outbound/congestion/al-outbound-congestion-episodes.ts';
import { toIdleALOutboundPublicationStageReport } from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';
import { assertBoundedHistogram } from '@shared/measurement/assert-bounded-histogram.ts';

import { toArrivalRow } from './publication-workload-arrival-rows.ts';
import {
    ALL_SEQS,
    EXACT_RUN,
    OVERTAKEN_RUN,
    toAdmissionRow,
    toDiagnosticRow,
    toSentAtApiEpochMs,
    toStatsRow,
    toVerdictInput,
    VERDICT_POINT,
    without,
    type LayoutEventInput,
    type RunEvidenceInput,
    type StatsRowReadings
} from './publication-workload-run-evidence.ts';
import { POINT, QUARTER_LOSS } from './publication-workload-test-point.ts';

/** Seed 7 at a quarter drops these of a publisher's first 60 frames, 18 of them, the first frame among them. */
const SEED_7_QUARTER_DROPS = 18;
const NOTHING_OWED = 'the subscribers were owed no frame of agent-1, so the run measured nothing of it';
const WS_LOSS = { ...VERDICT_POINT, carrier: 'ws', loss: QUARTER_LOSS } as const;

/** Every agent plans version 5 at frame 31's send and accepts it 275 ms later. */
const LAYOUT_CHANGES: readonly LayoutEventInput[] = ['agent-1', 'agent-2', 'agent-3'].flatMap((agentId) => [
    { agentId, kind: 'layoutPlanned', version: 4, atEpochMs: toSentAtApiEpochMs(0) },
    { agentId, kind: 'layoutPlanned', version: 5, atEpochMs: toSentAtApiEpochMs(31) + 10 },
    { agentId, kind: 'layoutRemoved', version: 5, atEpochMs: toSentAtApiEpochMs(31) + 284 },
    { agentId, kind: 'layoutAccepted', version: 5, atEpochMs: toSentAtApiEpochMs(31) + 285 }
]);

function judge(changes: Partial<RunEvidenceInput>) {
    return computePublicationWorkloadVerdict(toVerdictInput({ ...EXACT_RUN, ...changes }));
}

function judged(changes: Partial<RunEvidenceInput>): PublicationWorkloadJudgedVerdict {
    const verdict = judge(changes);
    if (verdict.outcome === 'unusable') {
        throw new Error(`The evidence is unusable: ${verdict.issues.join('; ')}`);
    }
    if (verdict.evidence === 'incomplete') {
        throw new Error(`The evidence is incomplete: ${verdict.evidenceIssues.join('; ')}`);
    }
    return verdict;
}

/** The verdict on a failed run whose evidence is not whole; any other fails the test. */
function incomplete(input: PublicationWorkloadVerdictInput): PublicationWorkloadIncompleteVerdict {
    const verdict = computePublicationWorkloadVerdict(input);
    if (verdict.outcome === 'unusable' || verdict.evidence === 'whole') {
        throw new Error('The verdict is not one on incomplete evidence.');
    }
    return verdict;
}

function isRowOf(row: ApiJsonValue, agentId: string, seq: number): boolean {
    return decodeRecord(row).agentId === agentId && JSON.stringify(row).includes(`"seq":${seq},`);
}

/** The issues of evidence that must be refused; a verdict on it fails the test. */
function unusableIssues(input: PublicationWorkloadVerdictInput): string {
    const verdict = computePublicationWorkloadVerdict(input);
    expect(verdict.outcome).toBe('unusable');
    return verdict.outcome === 'unusable' ? verdict.issues.join('\n') : '';
}

function lostSeqs(verdict: PublicationWorkloadJudgedVerdict): Readonly<Record<string, readonly number[]>> {
    return Object.fromEntries(
        verdict.rooms[0].deliveries.map((delivery) => [delivery.subscriberAgentId, delivery.lost.map(({ seq }) => seq)])
    );
}

describe('publication workload verdict', () => {
    it('passes a run whose every admitted frame reached every subscriber once', () => {
        const verdict = judged({});
        expect(verdict).toMatchObject({ outcome: 'passed', failures: [] });
        expect(verdict.rooms[0].deliveries).toHaveLength(2);
        expect(verdict.rooms[0].deliveries[0]).toMatchObject({ admittedFrames: 60, arrivedFrames: 60, lostFrames: 0, lost: [] });
    });

    describe('with a frame a subscriber refused for a newer one', () => {
        it('passes, and counts it apart from the arrived and the lost at that subscriber and below it', () => {
            const verdict = judged(OVERTAKEN_RUN);
            expect(verdict).toMatchObject({ outcome: 'passed', failures: [] });
            expect(verdict.rooms[0].admissionLoggingSubscriberCount).toBe(2);
            expect(verdict.rooms[0].deliveries).toMatchObject(['agent-2', 'agent-3'].map((subscriberAgentId) => ({
                subscriberAgentId,
                arrivedFrames: 59,
                overtakenFrames: 1,
                overtaken: [{ seq: 31, sentAtEpochMs: toSentAtApiEpochMs(31), skippedByAgentId: 'agent-2' }],
                lostFrames: 0
            })));
            const markdown = toPublicationWorkloadVerdictMarkdown(verdict);
            expect(markdown).toContain('2 deliveries were overtaken');
            expect(markdown).toContain('0 lost and 2 overtaken over 2');
            expect(markdown).toContain('- agent-3: 1 of agent-1');
        });

        it('fails when the same run also lost a frame no page refused', () => {
            const verdict = judged({ ...OVERTAKEN_RUN, arrivedSeqs: { 'agent-2': without(31), 'agent-3': without(31, 40) } });
            expect(verdict.failures).toEqual(['agent-3 lost 1 of the 60 frames of agent-1 it was owed: 40']);
        });

        it('fails the agent below when no page logged the layout\'s edges', () => {
            expect(judged({ ...OVERTAKEN_RUN, nextHops: undefined }).failures)
                .toEqual(['agent-3 lost 1 of the 60 frames of agent-1 it was owed: 31']);
        });

        it('fails both when no page logged its admissions, as in the hosted manifests, and says so', () => {
            const verdict = judged({ ...OVERTAKEN_RUN, refusedSeqs: undefined });
            expect(verdict.failures).toHaveLength(2);
            expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain('No subscriber\'s page logged its admissions');
        });
    });

    it('fails a run that lost one frame at one subscriber, though its gates pass', () => {
        const verdict = judged({ arrivedSeqs: { 'agent-2': without(31), 'agent-3': ALL_SEQS }, layoutEvents: LAYOUT_CHANGES });
        expect(verdict.outcome).toBe('failed');
        expect(lostSeqs(verdict)).toEqual({ 'agent-2': [31], 'agent-3': [] });
        expect(verdict.rooms[0].deliveries[0].lost).toEqual([{
            seq: 31,
            sentAtEpochMs: toSentAtApiEpochMs(31),
            layoutChangeBefore: { version: 4, firstSeenAfterSendMs: -15_500 },
            layoutChangeAfter: { version: 5, firstSeenAfterSendMs: 10 }
        }]);
        expect(verdict.rooms[0].layoutChanges[1]).toEqual({
            version: 5,
            planned: { agentCount: 3, firstEpochMs: toSentAtApiEpochMs(31) + 10, lastEpochMs: toSentAtApiEpochMs(31) + 10 },
            accepted: { agentCount: 3, firstEpochMs: toSentAtApiEpochMs(31) + 285, lastEpochMs: toSentAtApiEpochMs(31) + 285 }
        });
        expect(verdict.clocks[0]).toMatchObject({ agentId: 'agent-1', readings: { before: { offsetMs: 400, uncertaintyMs: 3 } } });
    });

    it('fails a run in which a subscriber logged a frame twice', () => {
        const verdict = judged({ arrivedSeqs: { 'agent-2': [...ALL_SEQS, 7], 'agent-3': ALL_SEQS } });
        expect(verdict.outcome).toBe('failed');
        expect(verdict.failures.join()).toContain('agent-2 logged 1 copies beyond the first');
    });

    it('reads a row the recorder wrote twice as one', () => {
        const input = toVerdictInput(EXACT_RUN);
        const eventRows = [...input.evidence.eventRows, input.evidence.eventRows.at(-1) ?? null];
        expect(computePublicationWorkloadVerdict({ ...input, evidence: { ...input.evidence, eventRows } }))
            .toMatchObject({ outcome: 'passed', failures: [] });
    });

    it('counts a frame no stage admitted and no subscriber got as no loss, and reports it', () => {
        const verdict = judged({ admitted: 58, arrivedSeqs: { 'agent-2': without(9, 40), 'agent-3': without(9, 40) } });
        expect(verdict).toMatchObject({ outcome: 'passed', failures: [] });
        expect(verdict.rooms[0].deliveries[0]).toMatchObject({ admittedFrames: 58, notAdmittedFrames: 2, lostFrames: 0 });
        expect(toPublicationWorkloadVerdictMarkdown(verdict)).toMatch(/\*\*PASSED\*\*.*; 2 frames were never admitted\./);
        expect(toPublicationWorkloadVerdictMarkdown(judged({}))).not.toContain('never admitted');
    });

    it('fails a run in which a publisher\'s stage admitted nothing, though nothing it owed is missing', () => {
        const verdict = judged({ admitted: 0, arrivedSeqs: { 'agent-2': [], 'agent-3': [] } });
        expect(verdict).toMatchObject({ outcome: 'failed', failures: [NOTHING_OWED] });
    });

    it('fails a loss run on ws whose every admitted frame was dropped, so that none was owed', () => {
        const verdict = judged({ parameters: WS_LOSS, admitted: 1, dropped: 1, arrivedSeqs: { 'agent-2': [], 'agent-3': [] } });
        expect(verdict).toMatchObject({ outcome: 'failed', failures: [NOTHING_OWED] });
    });

    it('fails a run in which an admitted frame reached no subscriber, and names it lost at each', () => {
        const verdict = judged({ arrivedSeqs: { 'agent-2': without(31), 'agent-3': without(31) } });
        expect(verdict.outcome).toBe('failed');
        expect(lostSeqs(verdict)).toEqual({ 'agent-2': [31], 'agent-3': [31] });
        expect(verdict.rooms[0].deliveries.map(({ notAdmittedFrames, overtakenFrames }) => ({ notAdmittedFrames, overtakenFrames })))
            .toEqual([{ notAdmittedFrames: 0, overtakenFrames: 0 }, { notAdmittedFrames: 0, overtakenFrames: 0 }]);
    });

    it('fails when frames beyond those not admitted are missing, naming what the record can name', () => {
        // One frame was not admitted; 9 and 40 reached no one, so either of them is it, and 22 reached agent-3 alone.
        const verdict = judged({ admitted: 59, arrivedSeqs: { 'agent-2': without(9, 22, 40), 'agent-3': without(9, 40) } });
        expect(verdict.outcome).toBe('failed');
        const [second, third] = verdict.rooms[0].deliveries;
        expect(second).toMatchObject({ lostFrames: 2, unnamedLostFrames: 1, unnamedLostAmong: [9, 40] });
        expect(second.lost.map(({ seq }) => seq)).toEqual([22]);
        expect(third).toMatchObject({ lostFrames: 1, lost: [], unnamedLostFrames: 1, unnamedLostAmong: [9, 40] });
    });

    describe('under the seeded loss', () => {
        const exempt = computePublicationWorkloadLostSequenceNumbers(WS_LOSS, 60);

        it('passes on ws when every subscriber got what was admitted less what the fault dropped', () => {
            const arrived = without(...exempt);
            const verdict = judged({ parameters: WS_LOSS, dropped: SEED_7_QUARTER_DROPS, arrivedSeqs: { 'agent-2': arrived, 'agent-3': arrived } });
            expect(verdict).toMatchObject({ outcome: 'passed', failures: [] });
            expect(verdict.rooms[0].deliveries[0]).toMatchObject({ droppedFrames: 18, arrivedFrames: 42, lostFrames: 0 });
        });

        it('fails on ws when a frame the seed let pass is missing', () => {
            const kept = ALL_SEQS.find((seq) => !exempt.includes(seq))!;
            const verdict = judged({
                parameters: WS_LOSS,
                dropped: SEED_7_QUARTER_DROPS,
                arrivedSeqs: { 'agent-2': without(...exempt, kept), 'agent-3': without(...exempt, kept) }
            });
            expect(verdict.outcome).toBe('failed');
            expect(lostSeqs(verdict)).toEqual({ 'agent-2': [kept], 'agent-3': [kept] });
        });

        it('expects every frame on rtc, whose dropped sends are sent again', () => {
            const parameters = { ...VERDICT_POINT, loss: QUARTER_LOSS };
            expect(judged({ parameters, dropped: 37 }).outcome).toBe('passed');
            const verdict = judged({ parameters, dropped: 37, arrivedSeqs: { 'agent-2': without(5), 'agent-3': ALL_SEQS } });
            expect(verdict.outcome).toBe('failed');
            expect(lostSeqs(verdict)['agent-2']).toEqual([5]);
        });

        it('fails when the fault dropped nothing', () => {
            const verdict = judged({ parameters: { ...VERDICT_POINT, loss: QUARTER_LOSS }, dropped: 0 });
            expect(verdict.outcome).toBe('failed');
            expect(verdict.failures.join()).toContain('the seeded loss of agent-1 dropped no send');
        });
    });

    it('fails a run the control server did not pass, whatever arrived', () => {
        const verdict = judged({ state: 'failed' });
        expect(verdict).toMatchObject({ outcome: 'failed', runState: 'failed' });
    });

    describe('with a subscriber that stopped below its count gate, before its stats', () => {
        const stoppedRun: RunEvidenceInput = {
            ...EXACT_RUN,
            state: 'failed',
            stoppedAgentIds: ['agent-3'],
            arrivedSeqs: { 'agent-2': without(40), 'agent-3': without(31, 40, 41, 42) }
        };
        const STOPPED =
            'the recipe of agent-3 stopped at publication-workload-subscriber-received, which failed, before its publication-workload-subscriber-stats';

        it('fails the failed run, names the command and lists what is missing as not final', () => {
            const verdict = incomplete(toVerdictInput(stoppedRun));
            expect(verdict).toMatchObject({
                outcome: 'failed',
                evidence: 'incomplete',
                runState: 'failed',
                failures: ['the distributed run ended failed, not passed'],
                missingSoFar: [
                    { publisherAgentId: 'agent-1', subscriberAgentId: 'agent-2', arrivedFrames: 59, missingFrames: 1 },
                    { publisherAgentId: 'agent-1', subscriberAgentId: 'agent-3', arrivedFrames: 56, missingFrames: 4 }
                ],
                duplicatesSoFar: [],
                notCompared: []
            });
            expect(verdict.evidenceIssues[0]).toContain(STOPPED);
            expect(verdict.evidenceIssues.join()).not.toContain('evicted');
            expect(verdict.missingSoFar[1].missing).toEqual([31, 40, 41, 42].map((seq) => ({
                senderId: 'session-publisher',
                seq,
                sentAtEpochMs: toSentAtApiEpochMs(seq)
            })));
            const markdown = toPublicationWorkloadVerdictMarkdown(verdict);
            expect(markdown).toContain('**FAILED**');
            expect(markdown).toContain(STOPPED);
            expect(markdown).toContain('not final');
            expect(markdown).toMatch(/\| 31 \| agent-1 \| agent-3 \| 2027-01-15T08:00:15\.500Z/);
        });

        it('says how many it cannot name where fewer frames were admitted than submitted', () => {
            const markdown = toPublicationWorkloadVerdictMarkdown(judge({
                ...stoppedRun,
                admitted: 59,
                arrivedSeqs: { 'agent-2': without(9, 40), 'agent-3': without(9, 40) }
            }));
            expect(markdown).toContain('- agent-3: 1 of agent-1, 58 of 59 admitted arrived, 1 not named below\n');
            expect(toPublicationWorkloadVerdictMarkdown(judge(stoppedRun))).not.toContain('not named below');
        });

        it('lists no frame that arrived as missing for another row that cannot be read, and names that row once', () => {
            const input = toVerdictInput(stoppedRun);
            const eventRows = input.evidence.eventRows.map((row) =>
                isRowOf(row, 'agent-3', 7) ? JSON.parse(JSON.stringify(row).replace('"seq":7', '"seq":null')) : row
            );
            for (const resultRows of [input.evidence.resultRows, input.evidence.resultRows.slice(0, 2)]) {
                const verdict = incomplete({ ...input, evidence: { ...input.evidence, resultRows, eventRows } });
                expect(verdict.missingSoFar[1].missing.map(({ seq }) => seq)).toEqual([7, 31, 40, 41, 42]);
                expect(toPublicationWorkloadVerdictMarkdown(verdict))
                    .toContain('A copy whose row is named above as unreadable counts as missing.');
                expect(verdict.evidenceIssues.filter((issue) => issue.includes('.seq must be'))).toEqual([
                    '$.rooms[0].subscribers[1].arrivals[6].value.payload.data.payload.seq must be a whole number of at least 1'
                ]);
            }
        });

        it('lists the frames logged twice so far, but no row the recorder wrote twice, in one version or two', () => {
            const input = toVerdictInput({ ...stoppedRun, arrivedSeqs: { 'agent-2': [...ALL_SEQS, 7], 'agent-3': ALL_SEQS } });
            const { eventRows } = input.evidence;
            const last = decodeRecord(eventRows.at(-1));
            for (const rows of [eventRows, [...eventRows, eventRows.at(-1)!], [...eventRows, { ...last, atEpochMs: 5 } as ApiJsonValue]]) {
                const verdict = incomplete({ ...input, evidence: { ...input.evidence, eventRows: rows } });
                expect(verdict.duplicatesSoFar).toEqual([{ subscriberAgentId: 'agent-2', seqs: [7] }]);
                expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain('- agent-2 logged more than one copy of 7');
            }
        });

        it('lists no frame as missing whose arrival either version of a row names', () => {
            const input = toVerdictInput({ ...stoppedRun, arrivedSeqs: { 'agent-2': ALL_SEQS, 'agent-3': without(60) } });
            const row = input.evidence.eventRows.find((candidate) => isRowOf(candidate, 'agent-3', 59))!;
            const other = JSON.parse(JSON.stringify(row).replace('"seq":59', '"seq":60'));
            const verdict = incomplete({ ...input, evidence: { ...input.evidence, eventRows: [...input.evidence.eventRows, other] } });
            expect(verdict.missingSoFar.map(({ missingFrames }) => missingFrames)).toEqual([0, 0]);
        });

        it('says that nothing is missing of the pairs compared alone, and names who was left out', () => {
            const input = toVerdictInput({ ...stoppedRun, stoppedAgentIds: [], arrivedSeqs: { 'agent-2': [...ALL_SEQS, 7], 'agent-3': without(5) } });
            const { distributedRun } = input.evidence;
            const withLinks = (commandLinks: typeof distributedRun.commandLinks) =>
                incomplete({ ...input, evidence: { ...input.evidence, distributedRun: { ...distributedRun, commandLinks } } });
            const unnamed = withLinks(
                distributedRun.commandLinks.map((link) => link.agentId === 'agent-3' ? { ...link, recipeId: undefined } : link)
            );
            expect(unnamed.notCompared).toEqual([
                'agent-3, which ran no publisher or subscriber recipe of the point',
                '1 of the 2 agents meant to run publication-workload-room-1-subscriber, which no start command names'
            ]);
            const markdown = toPublicationWorkloadVerdictMarkdown(unnamed);
            expect(markdown).toContain('The logs of the 1 publisher and subscriber pairs compared lack none of the admitted frames.');
            expect(markdown).toContain('- agent-3, which ran no publisher');
            const [publisher, second] = distributedRun.commandLinks;
            // agent-3 has no start command, and another agent's second one stands for none of it.
            for (const links of [[publisher, second], [publisher, publisher, second, second]]) {
                const { notCompared, missingSoFar, duplicatesSoFar } = withLinks(links);
                expect(notCompared).toEqual(['1 of the 2 agents meant to run publication-workload-room-1-subscriber, which no start command names']);
                expect(missingSoFar.map(({ subscriberAgentId }) => subscriberAgentId)).toEqual(['agent-2']);
                expect(duplicatesSoFar).toEqual([{ subscriberAgentId: 'agent-2', seqs: [7] }]);
            }
        });

        it('does not name an absent churner as left out: none is compared', () => {
            const churn = { kind: 'cycles', of: 'membership', churnersPerRoom: 1, cycleCount: 2, presentMs: 6_000, absentMs: 3_000 } as const;
            const input = toVerdictInput({ ...stoppedRun, parameters: { ...POINT, churn } });
            // A point with churn keeps its agents' own clocks, so its publisher takes no reading.
            const resultRows = ['clock', 'clock-after'].reduce(
                (rows, command) => rows.map((row) => withoutCommand(row, `publication-workload-publisher-${command}`)),
                input.evidence.resultRows
            );
            const verdict = incomplete({ ...input, evidence: { ...input.evidence, resultRows } });
            expect(verdict.notCompared).toEqual([]);
        });

        it('lists nothing where the publisher\'s own results are not whole, and names it', () => {
            const input = toVerdictInput(stoppedRun);
            const resultRows = input.evidence.resultRows.map((row) => withoutCommand(row, 'publication-workload-publisher-stats'));
            const verdict = incomplete({ ...input, evidence: { ...input.evidence, resultRows } });
            expect(verdict).toMatchObject({
                outcome: 'failed',
                missingSoFar: [],
                notCompared: [expect.stringMatching(/^publisher agent-1: .*stats/)]
            });
            expect(toPublicationWorkloadVerdictMarkdown(verdict)).not.toContain('lack none');
        });

        it('lists what an agent with no results row is missing too, and names it', () => {
            const input = toVerdictInput(stoppedRun);
            const verdict = incomplete({
                ...input,
                evidence: { ...input.evidence, resultRows: input.evidence.resultRows.slice(0, 2) }
            });
            expect(verdict).toMatchObject({
                outcome: 'failed',
                evidenceIssues: [expect.stringContaining('results.jsonl holds no row of agent-3')],
                missingSoFar: [{ missingFrames: 1 }, { subscriberAgentId: 'agent-3', missingFrames: 4 }]
            });
        });

        it.each(['passed', 'running'] as const)('calls the same evidence of a run that is %s unusable', (state) => {
            const issues = unusableIssues(toVerdictInput({ ...stoppedRun, state }));
            expect(issues).toContain(STOPPED);
            expect(issues).not.toContain('evicted');
        });

        it('gives a run that has not ended no verdict on whole evidence either', () => {
            expect(unusableIssues(toVerdictInput({ ...EXACT_RUN, state: 'running' })))
                .toBe('the distributed run has not ended: it is running');
            expect(unusableIssues(toVerdictInput({ ...EXACT_RUN, state: 'running', arrivedSeqs: { 'agent-2': without(5), 'agent-3': ALL_SEQS } })))
                .toBe('the distributed run has not ended: it is running');
        });

        it.each(['cancelled', 'timed-out'] as const)('fails a run that was %s', (state) => {
            expect(judge({ ...stoppedRun, state })).toMatchObject({ failures: [`the distributed run ended ${state}, not passed`] });
        });
    });

    describe('refuses evidence that cannot show an exact run', () => {
        const input = toVerdictInput(EXACT_RUN);
        const { evidence } = input;

        it('without an agent\'s results', () => {
            const issues = unusableIssues({ ...input, evidence: { ...evidence, resultRows: evidence.resultRows.slice(0, 2) } });
            expect(issues).toContain('results.jsonl holds no row of agent-3');
        });

        it('with a result kept without its values', () => {
            const resultRows = evidence.resultRows.map((row) => ({ ...decodeRow(row), fullResult: null }));
            expect(unusableIssues({ ...input, evidence: { ...evidence, resultRows } })).toContain('fullResult');
        });

        it('with a subscriber\'s count missing', () => {
            const resultRows = evidence.resultRows.map((row) => withoutCommand(row, 'publication-workload-subscriber-received'));
            expect(unusableIssues({ ...input, evidence: { ...evidence, resultRows } })).toContain('.received');
        });

        it('with events cut from the start, the middle or the end, or a publisher\'s one', () => {
            const { eventRows } = evidence;
            for (const cut of [eventRows.slice(5), eventRows.toSpliced(20, 1), eventRows.slice(0, -1), eventRows.slice(1)]) {
                expect(unusableIssues({ ...input, evidence: { ...evidence, eventRows: cut } })).toMatch(/events\.jsonl lacks \d+ of the \d+ events/);
            }
        });

        it('with a frame lost whose row the recorder may have dropped', () => {
            const overflow = toControlArtifactOverflowRow({ omittedResults: 0, omittedEventRows: 3, omittedBytes: 9, maxPendingBytes: 1 }, 1);
            const eventRows = [...evidence.eventRows, decodeJsonValue(overflow) ?? null];
            expect(unusableIssues({ ...input, evidence: { ...evidence, eventRows } })).toContain('dropped 3 event rows');
        });

        it('with a frame from a sender that is no publisher of the room', () => {
            const stranger = toArrivalRow({ agentId: 'agent-2', senderId: 'session-stranger', seq: 4, sentAtEpochMs: 1, atEpochMs: 2 });
            expect(unusableIssues(toVerdictInput({ ...EXACT_RUN, extraRows: { 'agent-2': [stranger] } })))
                .toContain('agent-2 logged 1 frames of session-stranger, which is no publisher of its room');
        });

        it('with two events under one number that differ', () => {
            const last = decodeRow(evidence.eventRows.at(-1) ?? null);
            const eventRows = [...evidence.eventRows, { ...last, atEpochMs: 5 } as ApiJsonValue];
            expect(unusableIssues({ ...input, evidence: { ...evidence, eventRows } })).toContain('events.jsonl holds different rows of event');
        });

        it('with more frames at the subscribers than the stage admitted', () => {
            expect(unusableIssues(toVerdictInput({ ...EXACT_RUN, admitted: 57 }))).toContain('more frames than');
        });

        it.each([
            ['counts one admitted frame too few', { admitted: 59 }, 'staged 60 frames, not the 59 it admitted, superseded, expired or cancelled'],
            ['counts one staged frame too many', { staged: 61 }, 'staged 61 frames, not the 60 it admitted, superseded, expired or cancelled'],
            ['is short of a submitted frame', { staged: 59, admitted: 59 }, 'staged or refused 59 frames, and its loop submitted 60'],
            ['counts a frame no loop ran', { staged: 61, superseded: 1 }, 'staged or refused 61 frames, and its loop submitted 60'],
            ['is idle, as a stopped stage reports', { staged: 0, admitted: 0 }, 'staged or refused 0 frames, and its loop submitted 60']
        ])('with a stage that %s, so that a frame that reached no one is in no count', (_, stageCounters, issue) => {
            const arrivedSeqs = { 'agent-2': without(31), 'agent-3': without(31) };
            expect(unusableIssues(toVerdictInput({ ...EXACT_RUN, stageCounters, arrivedSeqs }))).toContain(`the stage of agent-1 ${issue}`);
        });

        it('with more frames dropped on ws than the seed drops of those admitted', () => {
            const dropped = computePublicationWorkloadLostSequenceNumbers(WS_LOSS, 60);
            const arrived = without(...dropped, ALL_SEQS.find((seq) => !dropped.includes(seq))!);
            const run = { ...EXACT_RUN, parameters: WS_LOSS, dropped: 19, arrivedSeqs: { 'agent-2': arrived, 'agent-3': arrived } };
            expect(unusableIssues(toVerdictInput(run)))
                .toBe('the fault of agent-1 dropped 19 frames, and the seed drops 18 of the 60 admitted');
            const ofFirst = computePublicationWorkloadLostSequenceNumbers(WS_LOSS, 30).length;
            expect(unusableIssues(toVerdictInput({ ...run, admitted: 30, dropped: ofFirst + 1, arrivedSeqs: { 'agent-2': [], 'agent-3': [] } })))
                .toBe(`the fault of agent-1 dropped ${ofFirst + 1} frames, and the seed drops ${ofFirst} of the 30 admitted`);
        });
    });

    describe('reports the clocks, and gates nothing on them', () => {
        it('says the percentiles are not usable when ages were read as zero', () => {
            const verdict = judged({ sampleAgeClock: { toleranceMs: 256, zeroedSamples: 12, lowestAgeMs: -5 } });
            expect(verdict.outcome).toBe('passed');
            expect(verdict.ages[0]).toEqual({
                subscriberAgentId: 'agent-2',
                percentilesUsable: false,
                zeroedSamples: 12,
                lowestAgeMs: -5,
                uncertaintyMs: 7,
                lowestAgeWithinUncertainty: true
            });
            expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain('percentiles are not usable');
        });

        it('states the range 95 % of the frames arrived in, and each subscriber over 1 s', () => {
            const toMarkdown = (sampleAgesMs: Readonly<Record<string, number>>) => toPublicationWorkloadVerdictMarkdown(judged({ sampleAgesMs }));

            expect(toMarkdown({})).toContain('95 % of the frames arrived within: 20 ms. Subscribers over 1 s: none.');
            expect(toMarkdown({ 'agent-3': 1_500 })).toContain(
                '95 % of the frames arrived within: 1000 to 1500 ms. Subscribers over 1 s: agent-3 (1500 ms).'
            );
        });

        it('says a lowest age below the two uncertainties is no error of the readings', () => {
            const verdict = judged({ sampleAgeClock: { toleranceMs: 256, zeroedSamples: 1, lowestAgeMs: -40 } });
            expect(verdict.ages[0]).toMatchObject({ lowestAgeMs: -40, lowestAgeWithinUncertainty: false });
        });

        it('reports the drift between an agent\'s two readings beside their uncertainties', () => {
            const verdict = judged({ driftMs: { 'agent-3': 90, 'agent-2': -6 } });
            expect(verdict.outcome).toBe('passed');
            expect(verdict.clocks.map(({ agentId, drift }) => [agentId, drift])).toEqual([
                ['agent-1', { driftMs: 0, uncertaintyMs: 6, withinUncertainty: true }],
                ['agent-2', { driftMs: -6, uncertaintyMs: 8, withinUncertainty: true }],
                ['agent-3', { driftMs: 90, uncertaintyMs: 8, withinUncertainty: false }]
            ]);
        });
    });

    describe('reports what the pages recorded of themselves, and gates nothing on it', () => {
        const RELAY = { connectionState: 'connected', candidatePairId: 'CP1', localCandidateType: 'relay', remoteCandidateType: 'srflx' };
        const FAR_END = { connectionState: 'connected', candidatePairId: 'CP9', localCandidateType: 'host', remoteCandidateType: 'relay' };
        const DIRECT = { connectionState: 'connected', candidatePairId: 'CP2', localCandidateType: 'host', remoteCandidateType: 'host' };

        it('says that nothing is recorded where no page read itself, and passes the same run', () => {
            const verdict = judged({});
            expect(verdict.outcome).toBe('passed');
            expect(verdict.recordings.pairs).toEqual([]);
            expect(verdict.recordings.agents.map(({ connect, ...recording }) => recording)).toEqual(
                ['agent-1', 'agent-2', 'agent-3'].map((agentId) => ({
                    agentId,
                    samples: 0,
                    relayedBytes: null,
                    highestAlm: null,
                    highestCongestion: null
                }))
            );
            expect(verdict.recordings.agents.map(({ connect }) => connect === null)).toEqual([false, true, true]);
            const markdown = toPublicationWorkloadVerdictMarkdown(verdict);
            expect(markdown).toContain('Browser pairs over RTC: not recorded.');
            expect(markdown).toMatch(/\| agent-2 \| not recorded \| 0 \| not recorded \|/);
        });

        it('names each pair once by both pages, on the last path either page knew, and what became of the others', () => {
            const verdict = judged({
                extraRows: {
                    'agent-1': [
                        toStatsRow('agent-1', 3, [{ peerId: 'session-agent-2', ...DIRECT }, { peerId: 'session-agent-3', connectionState: 'closed' }]),
                        toStatsRow('agent-1', 1, [{ peerId: 'session-agent-2', ...FAR_END }, { peerId: 'session-agent-3', connectionState: 'connecting' }])
                    ],
                    // The log holds each page's rows together: these stand after agent-1's later one.
                    'agent-2': [
                        toStatsRow('agent-2', 1, [{ peerId: 'session-publisher', ...RELAY }, { peerId: 'session-agent-3', ...DIRECT }]),
                        toStatsRow('agent-2', 4, [{ peerId: 'session-publisher', connectionState: 'failed' }, { peerId: 'session-agent-3', ...RELAY }])
                    ],
                    'agent-3': [toStatsRow('agent-3', 1, [])]
                }
            });
            expect(verdict.outcome).toBe('passed');
            expect(verdict.recordings.pairs).toEqual([
                { between: ['agent-1', 'agent-2'], path: 'direct', relayedAtSomeTime: true },
                { between: ['agent-1', 'agent-3'], path: 'not-finished', relayedAtSomeTime: false },
                { between: ['agent-2', 'agent-3'], path: 'relayed', relayedAtSomeTime: true }
            ]);
            expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain(
                'Browser pairs over RTC: 1 direct at the last reading, 1 of them relayed at some time; 1 relayed; ' +
                    '0 failed; 1 not finished; 0 not recorded.\nPairs that could not connect directly: 1, the relayed and the failed.'
            );
        });

        it.each([
            ['read only as disconnected', { ...RELAY, connectionState: 'disconnected' }, 'relayed'],
            ['with bytes on it before it failed', { ...DIRECT, connectionState: 'failed', bytesSent: 0, bytesReceived: 9 }, 'direct'],
            ['that failed on a pair without a byte', { ...DIRECT, connectionState: 'failed', bytesSent: 0, bytesReceived: 0 }, 'failed'],
            ['connected without its candidates', { connectionState: 'connected' }, 'not-recorded'],
            ['without a state', {}, 'not-recorded'],
            ['only seen as new', { connectionState: 'new' }, 'not-finished']
        ])('takes a pair %s for what the reading shows', (_, reading, path) => {
            const verdict = judged({
                extraRows: { 'agent-2': [toStatsRow('agent-2', 1, [{ peerId: 'session-agent-3', ...reading }])], 'agent-3': [toStatsRow('agent-3', 1, [])] }
            });
            expect(verdict.recordings.pairs).toEqual([{ between: ['agent-2', 'agent-3'], path, relayedAtSomeTime: path === 'relayed' }]);
        });

        it('counts no agent as its own peer after a session change, and no session it cannot name as an agent', () => {
            const verdict = judged({
                extraRows: {
                    'agent-1': [
                        toStatsRow('agent-1', 1, [{ peerId: 'session-gone', ...DIRECT }, { peerId: 'session-agent-2', ...DIRECT }]),
                        toStatsRow('agent-1', 2, [{ peerId: 'session-publisher', ...DIRECT }], { sessionId: 'session-publisher-2' })
                    ],
                    'agent-2': [toStatsRow('agent-2', 1, [{ peerId: 'session-publisher-2', ...DIRECT }])]
                }
            });
            expect(verdict.recordings.pairs).toEqual([{ between: ['agent-1', 'agent-2'], path: 'direct', relayedAtSomeTime: false }]);
            expect(verdict.recordings.unnamedSessions).toEqual(['session-gone']);
            expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain('Sessions no agent named as its own, left out of the pairs: 1.');
        });

        it('adds up the highest count of each relayed pair at the relay\'s own end, so that no byte counts twice', () => {
            const relayed = (at: number, bytesSent: number, bytesReceived: number, change: ApiJsonObject = {}, own: StatsRowReadings = {}) =>
                toStatsRow('agent-2', at, [{ peerId: 'session-publisher', ...RELAY, bytesSent, bytesReceived, ...change }], own);
            const verdict = judged({
                extraRows: {
                    'agent-1': [toStatsRow('agent-1', 5, [{ peerId: 'session-agent-2', ...FAR_END, bytesSent: 900, bytesReceived: 900 }])],
                    'agent-2': [
                        relayed(1, 100, 50),
                        relayed(2, 300, 60),
                        // Two readings overlapped, and the older one settled last.
                        relayed(3, 290, 60),
                        relayed(4, 500, 0, { candidatePairId: 'CP3' }),
                        relayed(5, 510, 7, { candidatePairId: 'CP3' }),
                        relayed(6, 1_000, 0, { peerId: 'session-agent-3' }),
                        relayed(7, 2_000, 0, {}, { sessionId: 'session-agent-2-again' }),
                        // The same bytes as at 5, by a page that no longer knew its session.
                        relayed(8, 510, 7, { candidatePairId: 'CP3' }, { sessionId: undefined })
                    ]
                }
            });
            expect(verdict.recordings.agents.map(({ agentId, samples, relayedBytes }) => [agentId, samples, relayedBytes])).toEqual([
                ['agent-1', 1, 0],
                ['agent-2', 8, 360 + 517 + 1_000 + 2_000],
                ['agent-3', 0, null]
            ]);
        });

        it('keeps the highest of each count an agent stood at, and says them in its row', () => {
            const counters = { dropped: 0, deferred: 4, handedOver: 5, rateLimited: 6, circuitOpen: 7, queuedBytesHighWater: 10 };
            const verdict = judged({
                extraRows: {
                    'agent-1': [toStatsRow('agent-1', 1, [], { congestion: { ...counters, dropped: 99 } })],
                    'agent-2': [
                        toStatsRow('agent-2', 1, [], { congestion: counters, alm: toLedger({ overloaded: true }) }),
                        toStatsRow('agent-2', 2, [], {
                            congestion: { ...counters, dropped: 3, deferred: 1 },
                            alm: toLedger({ usage: { admissions: 1, bytes: 2_002, oldestAgeMs: 1, tracks: 1 } })
                        })
                    ]
                }
            });
            const { highestAlm, highestCongestion } = verdict.recordings.agents[1];
            expect(highestCongestion).toEqual({ ...counters, dropped: 3 });
            expect(highestAlm).toEqual({
                admissions: 1_001,
                bytes: 2_002,
                oldestAgeMs: 1_003,
                tracks: 1_004,
                overloaded: true,
                orderingTracks: 1_005,
                deliveredMarkers: 1_006,
                repliesHeld: 1_007,
                replyWaitsOpen: 1_008,
                staged: 1_009,
                stagedBytes: 1_010,
                superseded: 1_011,
                expired: 1_012,
                refused: 1_013,
                openCongestionEpisodes: 1_014,
                evictedEdgeStreams: 1_015,
                heldEdgeMessages: 1_016,
                edgeGaps: 1_017,
                edgeLateDrops: 1_018,
                edgeHeldDropped: 1_019
            });
            expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain(
                '| agent-2 | not recorded | 2 | 0 bytes | 1001 messages, 2002 bytes, 1004 tracks, overloaded | 1003 ms | 1009 | 3, 4, 5 | 6, 7 |'
            );
        });

        it('takes the connect from the agent\'s final result, and from the log where that holds none', () => {
            const verdict = judged({
                extraRows: {
                    'agent-1': [toConnectRow('agent-1', 'publisher', { ok: true, durationMs: 5 })],
                    'agent-2': [toConnectRow('agent-2', 'subscriber', { ok: false, durationMs: 41_207 })],
                    'agent-3': [toConnectRow('agent-3', 'subscriber', { ok: true, durationMs: 6 })]
                }
            });
            expect(verdict.recordings.agents.map(({ connect }) => connect)).toEqual([
                { ok: true, durationMs: 1 },
                { ok: false, durationMs: 41_207 },
                { ok: true, durationMs: 6 }
            ]);
            const markdown = toPublicationWorkloadVerdictMarkdown(verdict);
            expect(markdown).toContain('| agent-2 | 41207 ms, failed | 0 |');
            expect(markdown).toContain(
                'A connect holds the room join and no sign-in. Every agent\'s but the room owner\'s, the first publisher\'s, also holds the wait for one ready RTC peer.'
            );
        });

        it('states a passed run\'s slow joins, every 503 and every return, and names the agents', () => {
            const toJoinRow = (agentId: string, answered503: number, durationMs: number) =>
                toDiagnosticRow(agentId, toSentAtApiEpochMs(1), 'connect.phase_completed', {
                    phase: 'room-join',
                    roomJoin: { answered503, askedAgain: answered503, durationMs }
                });
            const verdict = judged({
                extraRows: {
                    'agent-1': [toJoinRow('agent-1', 0, 900)],
                    'agent-2': [toJoinRow('agent-2', 1, 41_207)],
                    'agent-3': [toJoinRow('agent-3', 0, 800), toDiagnosticRow('agent-3', toSentAtApiEpochMs(1), 'rejoin.completed', { attempt: 1 })]
                }
            });
            expect(verdict.outcome).toBe('passed');
            expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain(
                'Room joins: 3, stated by 3 of 3 agents; 1 answers of 503, asked again 1 times; the longest join took 41207 ms. Pages that came back into their room: 1 times.\n\n' +
                    '- agent-2: 1 answers of 503, asked again 1 times, longest join 41207 ms, came back 0 times\n' +
                    '- agent-3: 0 answers of 503, asked again 0 times, longest join 800 ms, came back 1 times\n'
            );
        });

        it('reads no agent but those the run started', () => {
            const input = toVerdictInput({ ...EXACT_RUN, extraRows: { 'agent-2': [toStatsRow('agent-2', 1, [])] } });
            const eventRows = [...input.evidence.eventRows, toStatsRow('agent-9', 1, [{ peerId: 'session-agent-2', ...DIRECT }])];
            const verdict = computePublicationWorkloadVerdict({ ...input, evidence: { ...input.evidence, eventRows } });
            const recordings = verdict.outcome === 'unusable' ? null : verdict.recordings;
            expect(recordings?.pairs).toEqual([]);
            expect(recordings?.agents.map(({ agentId }) => agentId)).toEqual(['agent-1', 'agent-2', 'agent-3']);
        });

        it('reports the same of a run whose evidence is not whole', () => {
            const verdict = incomplete(toVerdictInput({
                ...EXACT_RUN,
                state: 'failed',
                stoppedAgentIds: ['agent-3'],
                extraRows: { 'agent-2': [toStatsRow('agent-2', 1, [])], 'agent-3': [toStatsRow('agent-3', 1, [{ peerId: 'session-agent-2', ...DIRECT }])] }
            }));
            expect(verdict.recordings?.pairs).toEqual([{ between: ['agent-2', 'agent-3'], path: 'direct', relayedAtSomeTime: false }]);
            expect(toPublicationWorkloadVerdictMarkdown(verdict)).toMatch(/### Connections and counters[^]*\| agent-3 \| [^\n]* \|\n$/);
        });

        function toConnectRow(agentId: string, role: string, outcome: { readonly ok: boolean; readonly durationMs: number; }): ApiJsonObject {
            const commandId = `publication-workload-${role}-connect`;
            const status = outcome.ok ? 'ok' : 'failed';
            const payload = { commandId, kind: 'rtc.connect', status, startedAtEpochMs: 1, endedAtEpochMs: 1 + outcome.durationMs, ...outcome };
            return {
                kind: 'event',
                name: commandId,
                status,
                agentId,
                atEpochMs: toSentAtApiEpochMs(0),
                value: { kind: 'result', topic: 'rallar.bb.command.result', payload }
            };
        }

        /** A ledger whose every count the record names is a number of its own. */
        function toLedger(changes: Partial<RallarBlackBoxTestAlmUsage>): ApiJsonObject {
            const stage = toIdleALOutboundPublicationStageReport(AL_PUBLICATION_STAGE_LIMITS);
            const ledger: RallarBlackBoxTestAlmUsage = {
                usage: { admissions: 1_001, bytes: 1_002, oldestAgeMs: 1_003, tracks: 1_004 },
                own: { admissions: 1, bytes: 1 },
                inbound: { admissions: 1, bytes: 1 },
                limits: AL_VOLATILE_SESSION_LIMITS,
                overloaded: false,
                orderingTracks: 1_005,
                deliveredMarkers: 1_006,
                repliesHeld: 1_007,
                replyWaitsOpen: 1_008,
                publication: {
                    ...stage,
                    staged: 1_009,
                    stagedBytes: 1_010,
                    counters: { ...stage.counters, superseded: 1_011, expired: 1_012, refused: 1_013 }
                },
                ordering: { entered: 0, omitted: 0, witnessed: 0, beforeEntry: 0 },
                congestionEpisodes: {
                    durationMs: assertBoundedHistogram(AL_CONGESTION_EPISODE_BOUNDS_MS, 'AL_CONGESTION_EPISODE_BOUNDS_MS'),
                    openEpisodes: 1_014,
                    unrecordedSamples: 0
                },
                edgeOrder: {
                    streams: 1,
                    evictedStreams: 1_015,
                    heldMessages: 1_016,
                    gaps: 1_017,
                    lateDrops: 1_018,
                    heldDropped: 1_019,
                    sendStreams: 1,
                    openSends: 1
                },
                ...changes
            };
            return JSON.parse(JSON.stringify(ledger));
        }
    });

    it('summarises a failure by sequence number, subscriber and send time', () => {
        const markdown = toPublicationWorkloadVerdictMarkdown(
            judge({ arrivedSeqs: { 'agent-2': without(31), 'agent-3': ALL_SEQS }, layoutEvents: LAYOUT_CHANGES })
        );
        expect(markdown).toContain('**FAILED**');
        expect(markdown).toMatch(/\| 31 \| agent-1 \| agent-2 \| 2027-01-15T08:00:15\.500Z/);
    });

    it.each([
        [
            'the publisher\'s page alone logged admissions',
            undefined,
            'No subscriber\'s page logged its admissions, so no missing frame could be shown to be overtaken.'
        ],
        ['the subscribers\' pages logged theirs', {}, '2 of the 2 subscribers\' pages logged their admissions, and no log proves that these were skips.']
    ])('says what the logs could show of a loss where %s', (_, refusedSeqs, text) => {
        const ofPublisher = toAdmissionRow({ agentId: 'agent-1', seq: 1, afterSendMs: 5, outcome: 'committed', reason: 'admitted' });
        const verdict = judge({ refusedSeqs, extraRows: { 'agent-1': [ofPublisher] }, arrivedSeqs: { 'agent-2': without(31), 'agent-3': ALL_SEQS } });
        expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain(text);
    });

    it('summarises unusable evidence as no verdict', () => {
        const input = toVerdictInput(EXACT_RUN);
        const markdown = toPublicationWorkloadVerdictMarkdown(
            computePublicationWorkloadVerdict({ ...input, evidence: { ...input.evidence, eventRows: [] } })
        );
        expect(markdown).toContain('**UNUSABLE EVIDENCE**');
        expect(markdown).not.toContain('PASSED');
    });
});

function decodeRow(row: ApiJsonValue): PublicationWorkloadVerdictInput['evidence']['resultRows'][number] & object {
    return decodeRecord(row) as Record<string, never>;
}

function withoutCommand(row: ApiJsonValue, commandId: string) {
    const text = JSON.stringify(row, (_, value) => Array.isArray(value) ? value.filter((entry) => decodeRecord(entry).commandId !== commandId) : value);
    return JSON.parse(text);
}
