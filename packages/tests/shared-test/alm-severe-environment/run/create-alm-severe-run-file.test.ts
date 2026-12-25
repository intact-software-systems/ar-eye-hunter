import { describe, expect, it } from 'vitest';

import { Either } from '@shared/resilience/Either.ts';

import { toAlmSeverePhaseTraffic } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-phase-traffic.ts';
import type { AlmSevereServerResendReading } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-run-evidence.ts';
import {
    createAlmSevereRunFile,
    toAlmSevereRunFileName,
    type AlmSevereRefusedRunFile,
    type AlmSevereRunFile,
    type CreateAlmSevereRunFileInput
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-run-file.ts';
import { decodeAlmSevereSummaryFile } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/summary/decode-alm-severe-summary-file.ts';
import {
    toAlmSevereRelayImpairments
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/to-alm-severe-relay-impairments.ts';

import { toAlmSevereTestCondition } from '../alm-severe-test-conditions.ts';
import { toAlmSevereRunRecord } from '../measures/alm-severe-run-record-fixture.ts';
import { toLinkEstimateFigures } from './alm-severe-link-estimate-fixture.ts';
import { at, toRejoinStep } from './alm-severe-page-log.ts';
import { toRelayTraffic } from './alm-severe-relay-traffic-fixture.ts';
import { toEvidence } from './alm-severe-run-evidence-fixture.ts';

const RECORD = toAlmSevereRunRecord({
    phaseEnds: [2000, 4000, 6000, 40_000],
    networkReturned: 4000,
    streams: [{
        sender: 'publisher',
        kind: 'command',
        firstDue: 0,
        intervalMs: 1000,
        ends: 8000,
        sends: [{ at: 0, deadline: 30_000, arrivals: { subscriber: 40 } }]
    }],
    players: [{ playerId: 'publisher' }, { playerId: 'subscriber' }]
});
const CONDITION = toAlmSevereTestCondition('mobile-like');
const TRAFFIC = toRelayTraffic({ stream: 7, datagram: 7 });

const INPUT: CreateAlmSevereRunFileInput = {
    runId: 'run-1',
    build: { commit: 'a', mainCommit: 'b', hasUncommittedChanges: false },
    processor: { model: 'EPYC', count: 4 },
    parameters: {
        condition: CONDITION,
        entryLimit: { maxRoundTripMs: 868 },
        carrier: 'rtc',
        seed: 3,
        outputDirectory: '/runs',
        recorderDirectory: '/recorder',
        phaseLengths: { settledMs: 2000, badMs: 2000, recoveryMs: 2000 },
        hasTrialPhases: true,
        networkRelays: TRAFFIC.parameters
    },
    apiMode: 'postgres',
    serverSettings: { SETTING: '1' },
    evidence: toEvidence({
        publisher: [],
        'joining-publisher': [],
        subscriber: [toRejoinStep(2700, 'gave_up', { attempt: 6 }), toRejoinStep(4010, 'resume_requested')]
    }, {
        stalls: [{ startsAtEpochMs: at(2500), endsAtEpochMs: at(2900) }],
        roomReadings: [
            { atEpochMs: at(500), answer: Either.ofRight(['session-a']) },
            { atEpochMs: at(1500), answer: Either.ofLeft('HTTP 429') }
        ],
        linkEstimates: [
            { phase: 'settled', playerId: 'publisher', atEpochMs: at(2001), answer: { kind: 'read', figures: toLinkEstimateFigures() } },
            { phase: 'bad', playerId: 'publisher', atEpochMs: at(4001), answer: { kind: 'not-connected' } }
        ],
        serverResends: [
            toServerReading('set-up', 1, 1),
            toServerReading('settled', 1, 1),
            toServerReading('bad', 8, 12),
            { phase: 'recovery', atEpochMs: at(6001), answer: { kind: 'failed', reason: 'HTTP 503' } },
            toServerReading('tail', 9, 14)
        ]
    }),
    applied: [{
        change: { kind: 'impair', offsetMs: 0, impairment: toAlmSevereRelayImpairments(CONDITION, 1) },
        changedAtEpochMs: { stream: at(2000), datagram: at(2001) },
        trafficBefore: TRAFFIC
    }],
    traffic: [toAlmSeverePhaseTraffic('bad', [TRAFFIC])],
    relaysAtEnd: toRelayTraffic({ stream: 0, datagram: 0 }),
    journalPath: '/recorder/runs/run-1/events.jsonl',
    cells: [{
        scenarioKey: 'edge-order-stream',
        feature: 'ordering',
        laneFamily: 'two-agent',
        carrier: 'rtc',
        outcome: { kind: 'failed', reasons: ['receiver: 7 of 8 arrived'] },
        durationMs: 21_000,
        network: { kind: 'not-changed' }
    }],
    record: Either.ofRight(RECORD)
};

function toServerReading(
    phase: AlmSevereServerResendReading['phase'],
    republished: number,
    recipientsResent: number
): AlmSevereServerResendReading {
    return { phase, atEpochMs: at(1), answer: { kind: 'read', counts: { republished, recipientsResent } } };
}

/** The file as a reader finds it. */
function toWritten(input: CreateAlmSevereRunFileInput) {
    const file = createAlmSevereRunFile(input).fold<AlmSevereRunFile | AlmSevereRefusedRunFile>((refused) => refused, (recorded) => recorded);
    return { name: toAlmSevereRunFileName(file), content: JSON.parse(JSON.stringify(file)) };
}

describe('the file of a severe-environment run', () => {
    it('holds what was run and applied, its standing, the steps of the way back, and the record with its measures', () => {
        const { name, content } = toWritten(INPUT);

        expect(name).toBe('run-1.json');
        expect(content).toMatchObject({
            kind: 'run',
            runId: 'run-1',
            build: { commit: 'a', mainCommit: 'b' },
            processor: { model: 'EPYC', count: 4 },
            condition: { name: 'mobile-like' },
            carrier: 'rtc',
            seed: 3,
            phaseLengths: { badMs: 2000 },
            standing: { kind: 'trial', reasons: [expect.stringContaining('length')] },
            applied: [{ change: { kind: 'impair', offsetMs: 0 }, changedAtEpochMs: { stream: at(2000), datagram: at(2001) } }],
            relayTraffic: [{ phase: 'bad', stream: { released: { units: 7 } } }],
            wayBackSteps: [
                { playerId: 'subscriber', atEpochMs: at(2700), step: 'gave_up', facts: { attempt: 6 } },
                { playerId: 'subscriber', atEpochMs: at(4010), step: 'resume_requested', facts: {} }
            ],
            failedRoomReadings: [{ atEpochMs: at(1500), reason: 'HTTP 429' }]
        });
        expect(content.applied[0]).not.toHaveProperty('trafficBefore');
        expect(content.record).toEqual(JSON.parse(JSON.stringify(RECORD)));
        expect(content.measures.deliveries[0]).toMatchObject({ phase: 'settled', offered: 1, arrived: 1 });
    });

    it('states what the server published again in each phase, and a phase with a failed read at one end as not measured', () => {
        expect(toWritten(INPUT).content.serverResends).toEqual([
            { phase: 'settled', republications: 0, copiesPublishedAgain: 0 },
            { phase: 'bad', republications: 7, copiesPublishedAgain: 11 },
            { phase: 'recovery', republications: 'not-measured', copiesPublishedAgain: 'not-measured' },
            { phase: 'tail', republications: 'not-measured', copiesPublishedAgain: 'not-measured' }
        ]);
    });

    it('states an estimate without a sample as one, and a page without a connection as no figures at all', () => {
        const { linkEstimates } = toWritten(INPUT).content;
        const [settled, bad] = linkEstimates.readings;

        expect(settled.answer.figures.ws).toEqual({
            receiptLatency: {
                hop: 'no-sample',
                subtree: 'no-sample',
                receiver: { meanMs: 41.5, variationMs: 6, sampleCount: 3, lastSampleAgeMs: 900 },
                leader: 'no-sample'
            },
            firstAnswerLatency: { meanMs: 12, variationMs: 2, sampleCount: 4, lastSampleAgeMs: 700 },
            loss: {
                firstAttemptCompletions: 3,
                retransmittedMessages: 1,
                receiptExhaustedMessages: 0,
                retransmittedShare: { mean: 0.25, sampleCount: 4, lastSampleAgeMs: 900 }
            },
            backpressure: { firstSends: 4, deferredFirstSends: 0, deferredShare: 'no-sample' }
        });
        expect(settled.answer.figures.rtc.loss.retransmittedShare).toBe('no-sample');
        expect(bad).toEqual({ phase: 'bad', playerId: 'publisher', atEpochMs: at(4001), answer: { kind: 'not-connected' } });
        expect(linkEstimates.meaning.meanMs).toContain('Milliseconds');
    });

    it('states the database its API answered, and no other', () => {
        const other: CreateAlmSevereRunFileInput = { ...INPUT, apiMode: 'pglite-memory' };

        expect(toWritten(INPUT).content.apiMode).toBe('postgres');
        expect(toWritten(other).content.apiMode).toBe('pglite-memory');
        expect(toWritten({ ...other, record: Either.ofLeft(['issue']) }).content.apiMode).toBe('pglite-memory');
    });

    it('holds every cell with its outcome, a refused run\'s too', () => {
        const cells = JSON.parse(JSON.stringify(INPUT.cells));

        expect(toWritten(INPUT).content).toMatchObject({ schemaVersion: 1, cells });
        expect(toWritten({ ...INPUT, record: Either.ofLeft(['issue']) }).content.cells).toEqual(cells);
    });

    it('names the limits its figures have', () => {
        const limits: string = toWritten(INPUT).content.limits.join('\n');

        expect(limits).toContain('2000000 bytes');
        expect(limits).toContain('steps of 1 s');
        expect(limits).toContain('up to 50 ms above');
        expect(limits).toContain('is reported only over ws');
        expect(limits).toContain('0.3 s');
        expect(limits).toContain('packet loss');
        expect(limits).toContain('PostgreSQL in its own process on that same machine');
        expect(limits).toContain('42 to 61 ms');
        expect(limits).toContain('that alone is no product bug');
        expect(limits).not.toContain('in memory');
    });

    it('of a refused run has a name of its own, every issue and what is left to find out why, and no record', () => {
        const issues = Array.from({ length: 30 }, (_, index) => `issue ${index}`);
        const silent = toAlmSeverePhaseTraffic('bad', [toRelayTraffic({ stream: 7, datagram: 0 })]);
        const { name, content } = toWritten({ ...INPUT, traffic: [silent], record: Either.ofLeft(issues) });

        expect(name).toBe('run-1.refused.json');
        expect(content).toMatchObject({
            kind: 'refused-run',
            build: { commit: 'a' },
            condition: { name: 'mobile-like' },
            phaseLengths: { badMs: 2000 },
            applied: [{ change: { kind: 'impair' } }],
            relayTraffic: [{ phase: 'bad' }],
            journalPath: '/recorder/runs/run-1/events.jsonl',
            evidence: {
                networkReturnedAtEpochMs: at(4000),
                stalls: [{ startsAtEpochMs: at(2500) }],
                agentIds: { publisher: 'publisher' },
                roomReadings: [{ answer: { right: ['session-a'] } }, { answer: { left: 'HTTP 429' } }]
            }
        });
        expect(content.issues).toEqual([...issues, expect.stringContaining('the datagram relay passed no packet on')]);
        expect(content.evidence).not.toHaveProperty('eventRows');
        ['record', 'measures', 'standing'].forEach((part) => expect(content).not.toHaveProperty(part));
    });

    it('can be read by a summary, as a run and as a refused one', () => {
        const refused: CreateAlmSevereRunFileInput = { ...INPUT, record: Either.ofLeft(['issue']) };

        expect(decodeAlmSevereSummaryFile(toWritten(INPUT).content).left).toBeUndefined();
        expect(decodeAlmSevereSummaryFile(toWritten(refused).content).left).toBeUndefined();
    });

    it('is refused for the relays alone, though its pages left a record', () => {
        const { name, content } = toWritten({
            ...INPUT,
            relaysAtEnd: { ...INPUT.relaysAtEnd, standInFailures: ['no port'] }
        });

        expect(name).toBe('run-1.refused.json');
        expect(content.issues).toEqual([expect.stringContaining('no port')]);
        expect(content).not.toHaveProperty('record');
    });
});
