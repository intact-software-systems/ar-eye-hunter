import { describe, expect, it } from 'vitest';

import type { PublicationWorkloadVerdict } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import { computePublicationWorkloadReplicaFaultVerdict } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/fault/compute-publication-workload-replica-fault-verdict.ts';
import {
    decodePublicationWorkloadReplicaFaultRecord,
    type PublicationWorkloadStoppedReplica
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/fault/decode-publication-workload-replica-fault-record.ts';
import { toPublicationWorkloadVerdictMarkdown } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/to-publication-workload-verdict-markdown.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    EXACT_RUN,
    PUBLISHER_ID,
    toDiagnosticRow,
    toSentAtApiEpochMs,
    toVerdictInput,
    without,
    type RunEvidenceInput
} from './publication-workload-run-evidence.ts';

/** The window holds 60 frames, 500 ms apart: the replica is stopped at frame 10 and healthy again 8 s later. */
const STOP_AT = toSentAtApiEpochMs(10);
const HEALTHY_AT = STOP_AT + 8_000;
const DUE_AT = HEALTHY_AT + 45_000;
const REPLICA: PublicationWorkloadStoppedReplica = {
    unit: 'rallar-api-v1-2.service',
    stopRequestedAtEpochMs: STOP_AT,
    stoppedAtEpochMs: STOP_AT + 100,
    startedAtEpochMs: STOP_AT + 6_000,
    healthyAtEpochMs: HEALTHY_AT
};
/** The record of a replica that was started and did not answer. */
const UNHEALTHY_REPLICA: PublicationWorkloadStoppedReplica = { ...REPLICA, healthyAtEpochMs: null };
const NOT_BACK = 'rallar-api-v1-2.service did not come back: it was started at 2027-01-15T08:00:11.000Z and did not answer within the ' +
    'fault\'s health wait';
const VOID = 'void, to be run again: ';
const NONE_DROPPED = `${VOID}no session is shown to have dropped between the stop and the replica being healthy again`;

const FAILED_RUN = 'the distributed run ended failed, not passed';
const DROP_UNKNOWN = 'no session is shown to have been dropped by the stop, and this evidence cannot show that none was';
const STOP_UNPLACED = 'no publisher left the times of its frames, so whether the stop was inside the window is not known';
const COMPARE_ARTIFACTS = 'compare results.jsonl and events.jsonl with those on the API host: if these were cut, fetch them again and judge again';

/** What is not known of the sessions of these agents. */
function toUnplacedIssue(agentIds: string): string {
    return `whether a session dropped is not known of ${agentIds}, since their clock against the API's, or a row of their socket, cannot be read`;
}

type SocketChange = readonly [atEpochMs: number, kind: 'open' | 'close', isOpen: boolean];

/** A page's own rows of its server socket, on its own clock, each `atEpochMs` being the API's. */
function toSocketRows(agentId: string, changes: readonly SocketChange[]): readonly ApiJsonObject[] {
    const connected: readonly [number, string, boolean] = [toSentAtApiEpochMs(0), 'connected', true];
    return [
        // A page that has not signed in names no session.
        toDiagnosticRow(agentId, toSentAtApiEpochMs(-1), 'ws.lifecycle', { kind: 'snapshot', status: { isOpen: false } }),
        ...[connected, ...changes].map(([atEpochMs, kind, isOpen]) =>
            toDiagnosticRow(agentId, atEpochMs, 'ws.lifecycle', { kind, status: { sessionId: `session-of-${agentId}`, isOpen } })
        )
    ];
}

function toExtraRows(changes: Readonly<Record<string, readonly SocketChange[]>>): RunEvidenceInput['extraRows'] {
    return Object.fromEntries(Object.entries(changes).map(([agentId, rows]) => [agentId, toSocketRows(agentId, rows)]));
}

interface FaultRunChanges {
    readonly sockets: Readonly<Record<string, readonly SocketChange[]>>;
    readonly run?: Partial<RunEvidenceInput>;
    readonly replica?: Either<readonly string[], PublicationWorkloadStoppedReplica>;
}

function judge({ sockets, run = {}, replica = Either.ofRight(REPLICA) }: FaultRunChanges): PublicationWorkloadVerdict {
    const input = toVerdictInput({ ...EXACT_RUN, ...run, extraRows: toExtraRows(sockets) });
    return computePublicationWorkloadReplicaFaultVerdict(input, replica);
}

/** A second away, from just after the stop. */
const SHORT_ABSENCE: readonly SocketChange[] = [[STOP_AT + 20, 'close', false], [STOP_AT + 1_020, 'open', true]];

describe('publication workload replica fault verdict', () => {
    it('passes a run whose every frame arrived and whose dropped sessions, the publisher\'s too, came back', () => {
        const verdict = judge({ sockets: { [PUBLISHER_ID]: SHORT_ABSENCE, 'agent-2': SHORT_ABSENCE, 'agent-3': [] } });
        const absence = { closings: 1, closedAtEpochMs: STOP_AT + 20, connectedAgainAtEpochMs: STOP_AT + 1_020, awayMs: 1_000 };

        expect(verdict).toMatchObject({ outcome: 'passed', evidence: 'whole', failures: [] });
        expect(verdict).toHaveProperty('replicaFault', {
            ...REPLICA,
            reconnectDueAtEpochMs: DUE_AT,
            droppedSessions: [
                { agentId: PUBLISHER_ID, sessionId: `session-of-${PUBLISHER_ID}`, ...absence },
                { agentId: 'agent-2', sessionId: 'session-of-agent-2', ...absence }
            ],
            unplacedAgentIds: []
        });
        const markdown = toPublicationWorkloadVerdictMarkdown(verdict);
        expect(markdown).toContain('`rallar-api-v1-2.service` was asked to stop at 2027-01-15T08:00:05.000Z');
        expect(markdown).toContain('| agent-2 | session-of-agent-2 | 20 ms | 1000 ms | 1 |');
    });

    it('fails a run with a lost frame on the frame alone, where the dropped sessions came back', () => {
        const verdict = judge({
            sockets: { 'agent-2': SHORT_ABSENCE },
            run: { arrivedSeqs: { ...EXACT_RUN.arrivedSeqs, 'agent-3': without(11) } }
        });
        expect(verdict).toMatchObject({
            outcome: 'failed',
            failures: ['agent-3 lost 1 of the 60 frames of agent-1 it was owed: 11'],
            replicaFault: { droppedSessions: [{ agentId: 'agent-2' }] }
        });
    });

    it('allows a session until 45 s after the replica is healthy, and fails one connected again later or never', () => {
        const verdict = judge({
            sockets: {
                [PUBLISHER_ID]: [[STOP_AT + 20, 'close', false], [DUE_AT, 'open', true]],
                'agent-2': [[STOP_AT + 20, 'close', false], [DUE_AT + 1, 'open', true]],
                'agent-3': [[STOP_AT + 20, 'close', false]]
            }
        });
        expect(verdict).toMatchObject({
            outcome: 'failed',
            failures: [
                'the dropped session of agent-2 was connected again 45001 ms after the replica was healthy, and 45000 ms are allowed',
                'the dropped session of agent-3 was not connected again to the end of its page\'s log'
            ]
        });
        expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain('| agent-3 | session-of-agent-3 | 20 ms | not back | 1 |');
    });

    it('holds a session that came back and dropped again to its last return, and counts no failed attempt as a drop', () => {
        const verdict = judge({
            sockets: {
                // The first attempt to reconnect failed.
                'agent-2': [[STOP_AT + 20, 'close', false], [STOP_AT + 500, 'close', false], [STOP_AT + 1_020, 'open', true]],
                'agent-3': [...SHORT_ABSENCE, [HEALTHY_AT + 2_000, 'close', false]]
            }
        });
        expect(verdict).toMatchObject({
            outcome: 'failed',
            failures: ['the dropped session of agent-3 was not connected again to the end of its page\'s log'],
            replicaFault: {
                droppedSessions: [
                    { agentId: 'agent-2', closings: 1, awayMs: 1_000 },
                    { agentId: 'agent-3', closings: 2, awayMs: null }
                ]
            }
        });
    });

    it('asks nothing of a session that came back in time and closed again after the 45 s', () => {
        const verdict = judge({ sockets: { 'agent-2': [...SHORT_ABSENCE, [DUE_AT + 1, 'close', false]] } });
        expect(verdict).toMatchObject({
            outcome: 'passed',
            replicaFault: { droppedSessions: [{ agentId: 'agent-2', closings: 1, awayMs: 1_000 }] }
        });
    });

    it('takes a close up to the page\'s clock uncertainty before the stop for the fault\'s', () => {
        expect(judge({ sockets: { 'agent-2': [[STOP_AT - 4, 'close', false], [STOP_AT + 500, 'open', true]] } }).outcome).toBe('passed');
        expect(judge({ sockets: { 'agent-2': [[STOP_AT - 60, 'close', false], [STOP_AT + 500, 'open', true]] } }))
            .toMatchObject({ outcome: 'unusable', issues: [NONE_DROPPED] });
        // The clock moved 80 ms over the window, so the page's early reading places the close that much less surely.
        expect(
            judge({
                sockets: { 'agent-2': [[STOP_AT - 60, 'close', false], [STOP_AT + 500, 'open', true]] },
                run: { driftMs: { 'agent-2': 80 } }
            }).outcome
        ).toBe('passed');
    });

    it('is void where no session dropped between the stop and the health, even if the run failed', () => {
        const sockets = {
            'agent-2': [[STOP_AT - 3_000, 'close', false], [STOP_AT - 2_000, 'open', true]],
            'agent-3': [[HEALTHY_AT + 1, 'close', false]]
        } as const;
        expect(judge({ sockets })).toEqual({ outcome: 'unusable', runState: 'passed', issues: [NONE_DROPPED] });
        expect(judge({ sockets, run: { state: 'failed' } }))
            .toEqual({ outcome: 'unusable', runState: 'failed', issues: [NONE_DROPPED] });
    });

    it('leaves a failed run failed where a page stopped before it counted its log, though no drop is shown', () => {
        const verdict = judge({ sockets: {}, run: { state: 'failed', stoppedAgentIds: ['agent-3'] } });
        expect(verdict).toMatchObject({ outcome: 'failed', evidence: 'incomplete', failures: [FAILED_RUN] });
        expect(verdict).toHaveProperty('evidenceIssues', expect.arrayContaining([DROP_UNKNOWN, COMPARE_ARTIFACTS]));
    });

    it('leaves a failed run failed where the page the stop dropped left no results, and names its agent', () => {
        const input = toVerdictInput({ ...EXACT_RUN, state: 'failed', extraRows: toExtraRows({ 'agent-2': SHORT_ABSENCE }) });
        const evidence = { ...input.evidence, resultRows: input.evidence.resultRows.toSpliced(1, 1) };
        const verdict = computePublicationWorkloadReplicaFaultVerdict({ ...input, evidence }, Either.ofRight(REPLICA));
        expect(verdict).toMatchObject({
            outcome: 'failed',
            evidence: 'incomplete',
            failures: [FAILED_RUN],
            replicaFault: { droppedSessions: [], unplacedAgentIds: ['agent-2'] }
        });
        expect(verdict).toHaveProperty(
            'evidenceIssues',
            expect.arrayContaining([toUnplacedIssue('agent-2'), DROP_UNKNOWN, COMPARE_ARTIFACTS])
        );
    });

    it.each([
        ['before the first frame', toSentAtApiEpochMs(1) - 1],
        ['after the last', toSentAtApiEpochMs(60) + 1]
    ])('is void where the replica was stopped %s', (_name, stopRequestedAtEpochMs) => {
        const replica = Either.ofRight<readonly string[], PublicationWorkloadStoppedReplica>({ ...REPLICA, stopRequestedAtEpochMs });
        const verdict = judge({ sockets: { 'agent-2': [[STOP_AT + 5_000, 'close', false], [STOP_AT + 6_000, 'open', true]] }, replica });
        expect(verdict.outcome).toBe('unusable');
        expect(verdict).toHaveProperty(
            'issues',
            expect.arrayContaining([expect.stringContaining(`${VOID}the replica was asked to stop at `)])
        );
    });

    it('is void for a fault that has no usable record, whatever else the run shows', () => {
        const replica = Either.ofLeft<readonly string[], PublicationWorkloadStoppedReplica>(['the record says interrupted']);
        expect(judge({ sockets: { 'agent-2': SHORT_ABSENCE }, run: { state: 'failed' }, replica }))
            .toEqual({ outcome: 'unusable', runState: 'failed', issues: [`${VOID}the record says interrupted`] });
    });

    it('is no pass and not void where a page\'s row of its socket cannot be read, which could hide a drop', () => {
        const input = toVerdictInput({
            ...EXACT_RUN,
            extraRows: {
                ...toExtraRows({ 'agent-2': SHORT_ABSENCE }),
                'agent-3': [toDiagnosticRow('agent-3', STOP_AT + 20, 'ws.lifecycle', { kind: 'close', status: {} })]
            }
        });
        expect(computePublicationWorkloadReplicaFaultVerdict(input, Either.ofRight(REPLICA)))
            .toEqual({
                outcome: 'unusable',
                runState: 'passed',
                issues: [toUnplacedIssue('agent-3'), 'events.jsonl is whole, so fetching it again does not help: run again']
            });
    });

    it('judges the sessions of a failed run with incomplete evidence, and names an agent whose clock was not read', () => {
        const input = toVerdictInput({
            ...EXACT_RUN,
            state: 'failed',
            stoppedAgentIds: ['agent-2'],
            extraRows: toExtraRows({ 'agent-2': [[STOP_AT + 20, 'close', false]], 'agent-3': SHORT_ABSENCE })
        });
        const withoutThird = {
            ...input,
            evidence: { ...input.evidence, resultRows: input.evidence.resultRows.slice(0, 2) }
        };
        const verdict = computePublicationWorkloadReplicaFaultVerdict(withoutThird, Either.ofRight(REPLICA));
        expect(verdict).toMatchObject({
            outcome: 'failed',
            evidence: 'incomplete',
            failures: [
                'the distributed run ended failed, not passed',
                'the dropped session of agent-2 was not connected again to the end of its page\'s log'
            ],
            replicaFault: { droppedSessions: [{ agentId: 'agent-2' }], unplacedAgentIds: ['agent-3'] }
        });
        expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain('a row of their socket, cannot be read: agent-3');
    });

    it('leaves evidence that can show no exact run unusable, where the fault itself is no reason to run again', () => {
        const verdict = judge({ sockets: { 'agent-2': SHORT_ABSENCE }, run: { stageCounters: { staged: 7 } } });
        expect(verdict.outcome).toBe('unusable');
        expect(JSON.stringify(verdict)).not.toContain('void');
    });

    it.each(
        [
            { state: 'passed', outcome: 'unusable', issuesAt: 'issues' },
            { state: 'failed', outcome: 'failed', issuesAt: 'evidenceIssues' }
        ] as const
    )('calls a $state run whose log was cut at the end of a row $outcome, not void, though no drop is shown', ({ state, outcome, issuesAt }) => {
        const input = toVerdictInput({ ...EXACT_RUN, state, extraRows: toExtraRows({ 'agent-2': SHORT_ABSENCE }) });
        const cutAt = input.evidence.eventRows.findIndex((row) => JSON.stringify(row).includes('"kind":"close"'));
        const evidence = { ...input.evidence, eventRows: input.evidence.eventRows.slice(0, cutAt) };
        const verdict = computePublicationWorkloadReplicaFaultVerdict({ ...input, evidence }, Either.ofRight(REPLICA));
        expect(verdict.outcome).toBe(outcome);
        expect(verdict).toHaveProperty(
            issuesAt,
            expect.arrayContaining([expect.stringContaining('events.jsonl lacks'), DROP_UNKNOWN, COMPARE_ARTIFACTS])
        );
        expect(JSON.stringify(verdict)).not.toContain('void');
    });

    it('leaves a failed run failed where its publisher left no times to place the stop among', () => {
        const input = toVerdictInput({ ...EXACT_RUN, state: 'failed', extraRows: toExtraRows({ 'agent-2': SHORT_ABSENCE }) });
        const evidence = { ...input.evidence, resultRows: input.evidence.resultRows.slice(1) };
        const verdict = computePublicationWorkloadReplicaFaultVerdict({ ...input, evidence }, Either.ofRight(REPLICA));
        expect(verdict).toMatchObject({
            outcome: 'failed',
            evidence: 'incomplete',
            failures: [FAILED_RUN],
            replicaFault: { droppedSessions: [{ agentId: 'agent-2' }], unplacedAgentIds: [PUBLISHER_ID] }
        });
        expect(verdict).toHaveProperty(
            'evidenceIssues',
            expect.arrayContaining([STOP_UNPLACED, toUnplacedIssue(PUBLISHER_ID), COMPARE_ARTIFACTS])
        );
    });
});

describe('publication workload verdict on a replica that did not come back', () => {
    const replica = Either.ofRight<readonly string[], PublicationWorkloadStoppedReplica>(UNHEALTHY_REPLICA);

    it('fails the run beside its lost frames, and reports every session dropped since the stop without a time it was due', () => {
        const verdict = judge({
            sockets: { 'agent-2': SHORT_ABSENCE, 'agent-3': [[DUE_AT + 1, 'close', false]] },
            run: { arrivedSeqs: { ...EXACT_RUN.arrivedSeqs, 'agent-3': without(11) } },
            replica
        });
        expect(verdict).toMatchObject({
            outcome: 'failed',
            evidence: 'whole',
            failures: ['agent-3 lost 1 of the 60 frames of agent-1 it was owed: 11', NOT_BACK],
            replicaFault: {
                healthyAtEpochMs: null,
                reconnectDueAtEpochMs: null,
                droppedSessions: [{ agentId: 'agent-2', awayMs: 1_000 }, { agentId: 'agent-3', awayMs: null }]
            }
        });
        expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain(
            'It did not answer within the fault\'s health wait, so no session was due back by a time.'
        );
    });

    it('fails a run in which no session dropped', () => {
        expect(judge({ sockets: {}, replica })).toMatchObject({
            outcome: 'failed',
            failures: [NOT_BACK],
            replicaFault: { droppedSessions: [], unplacedAgentIds: [] }
        });
    });

    it('fails a run with a socket row that cannot be read, and names its agent', () => {
        const input = toVerdictInput({
            ...EXACT_RUN,
            extraRows: {
                ...toExtraRows({ 'agent-2': SHORT_ABSENCE }),
                'agent-3': [toDiagnosticRow('agent-3', STOP_AT + 20, 'ws.lifecycle', { kind: 'close', status: {} })]
            }
        });
        expect(computePublicationWorkloadReplicaFaultVerdict(input, replica)).toMatchObject({
            outcome: 'failed',
            failures: [NOT_BACK],
            replicaFault: { droppedSessions: [{ agentId: 'agent-2' }], unplacedAgentIds: ['agent-3'] }
        });
    });

    it.each(['passed', 'running'] as const)('fails a %s run whose evidence can show no exact run, with what that lacks', (state) => {
        const verdict = judge({ sockets: {}, run: { state, stageCounters: { staged: 7 } }, replica });
        expect(verdict).toMatchObject({ outcome: 'failed', evidence: 'incomplete', runState: state, failures: [NOT_BACK] });
        expect(verdict).toHaveProperty('evidenceIssues', expect.arrayContaining([expect.stringContaining('agent-1')]));
    });

    it('fails a run whose publisher left no times to place the stop among', () => {
        const input = toVerdictInput({ ...EXACT_RUN, state: 'failed', stoppedAgentIds: [PUBLISHER_ID] });
        const evidence = { ...input.evidence, resultRows: [] };
        expect(computePublicationWorkloadReplicaFaultVerdict({ ...input, evidence }, replica)).toMatchObject({
            outcome: 'failed',
            failures: ['the distributed run ended failed, not passed', NOT_BACK]
        });
    });

    it('is void all the same where the replica was stopped outside the window', () => {
        const outside = { ...UNHEALTHY_REPLICA, stopRequestedAtEpochMs: toSentAtApiEpochMs(60) + 1 };
        expect(judge({ sockets: { 'agent-2': SHORT_ABSENCE }, replica: Either.ofRight(outside) })).toMatchObject({
            outcome: 'unusable',
            issues: [expect.stringContaining(`${VOID}the replica was asked to stop at `)]
        });
    });
});

describe('publication workload replica fault record', () => {
    const PLANNED = { unit: REPLICA.unit, holdSeconds: 30, secondsAfterWindowOpens: 60 };
    /** As `18-fault-api-replica.sh` writes it. */
    const RECORD = { port: 8081, holdSeconds: 30, stopMode: 'graceful', outcome: 'recovered', ...REPLICA };

    it('reads the times of a replica that recovered', () => {
        expect(decodePublicationWorkloadReplicaFaultRecord(RECORD, PLANNED).right).toEqual(REPLICA);
    });

    it('reads the times of a replica that was started and did not answer', () => {
        const record = { ...RECORD, outcome: 'unhealthy', healthyAtEpochMs: null };
        expect(decodePublicationWorkloadReplicaFaultRecord(record, PLANNED).right).toEqual(UNHEALTHY_REPLICA);
    });

    it.each([
        ['a refused stop', { ...RECORD, outcome: 'refused' }, 'the fault\'s record says refused'],
        ['an interrupted fault', { ...RECORD, outcome: 'interrupted' }, 'the fault\'s record says interrupted'],
        ['a failed fault', { ...RECORD, outcome: 'failed' }, 'the fault\'s record says failed'],
        ['a recovery with no time', { ...RECORD, healthyAtEpochMs: null }, 'the fault\'s record states no healthyAtEpochMs'],
        ['no object', [], 'the fault\'s record states no outcome'],
        ['a step with no time', { ...RECORD, startedAtEpochMs: null }, 'the fault\'s record states no startedAtEpochMs'],
        ['another replica', { ...RECORD, unit: 'rallar-api-v1.service' }, 'the fault\'s record is of rallar-api-v1.service, held down for 30 s'],
        ['another hold', { ...RECORD, holdSeconds: 5 }, 'the fault\'s record is of rallar-api-v1-2.service, held down for 5 s']
    ])('refuses %s', (_name, record, issue) => {
        expect(decodePublicationWorkloadReplicaFaultRecord(record, PLANNED).left).toEqual([expect.stringContaining(issue)]);
    });
});
