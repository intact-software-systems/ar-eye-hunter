import { describe, expect, it } from 'vitest';

import { Either } from '@shared/resilience/Either.ts';

import { toAlmSeverePhaseTraffic } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-phase-traffic.ts';
import {
    createAlmSevereRunFile,
    toAlmSevereRunFileName,
    type AlmSevereRefusedRunFile,
    type AlmSevereRunFile,
    type CreateAlmSevereRunFileInput
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-run-file.ts';
import {
    toAlmSevereRelayImpairments
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/to-alm-severe-relay-impairments.ts';

import { toAlmSevereTestCondition } from '../alm-severe-test-conditions.ts';
import { toAlmSevereRunRecord } from '../measures/alm-severe-run-record-fixture.ts';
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
    record: Either.ofRight(RECORD)
};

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

    it('names the limits its figures have', () => {
        const limits: string = toWritten(INPUT).content.limits.join('\n');

        expect(limits).toContain('2000000 bytes');
        expect(limits).toContain('steps of 1 s');
        expect(limits).toContain('up to 50 ms above');
        expect(limits).toContain('not fit for a benefit gate');
        expect(limits).toContain('0.3 s');
        expect(limits).toContain('packet loss');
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
