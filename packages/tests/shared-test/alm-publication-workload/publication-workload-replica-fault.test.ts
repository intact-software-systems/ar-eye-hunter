import { describe, expect, it } from 'vitest';

import type { PublicationWorkloadVerdict } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import { computePublicationWorkloadReplicaFaultVerdict } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/fault/compute-publication-workload-replica-fault-verdict.ts';
import {
    decodePublicationWorkloadReplicaFaultRecord,
    type PublicationWorkloadRecoveredReplica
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
const REPLICA: PublicationWorkloadRecoveredReplica = {
    unit: 'rallar-api-v1-2.service',
    stopRequestedAtEpochMs: STOP_AT,
    stoppedAtEpochMs: STOP_AT + 100,
    startedAtEpochMs: STOP_AT + 6_000,
    healthyAtEpochMs: HEALTHY_AT
};
const VOID = 'void, to be run again: ';
const NONE_DROPPED = `${VOID}no session is shown to have dropped between the stop and the replica being healthy again`;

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
    readonly replica?: Either<readonly string[], PublicationWorkloadRecoveredReplica>;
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
        expect(judge({ sockets, run: { state: 'failed', stoppedAgentIds: ['agent-3'] } }))
            .toEqual({ outcome: 'unusable', runState: 'failed', issues: [NONE_DROPPED] });
    });

    it.each([
        ['before the first frame', toSentAtApiEpochMs(1) - 1],
        ['after the last', toSentAtApiEpochMs(60) + 1]
    ])('is void where the replica was stopped %s', (_name, stopRequestedAtEpochMs) => {
        const replica = Either.ofRight<readonly string[], PublicationWorkloadRecoveredReplica>({ ...REPLICA, stopRequestedAtEpochMs });
        const verdict = judge({ sockets: { 'agent-2': [[STOP_AT + 5_000, 'close', false], [STOP_AT + 6_000, 'open', true]] }, replica });
        expect(verdict.outcome).toBe('unusable');
        expect(verdict).toHaveProperty(
            'issues',
            expect.arrayContaining([expect.stringContaining(`${VOID}the replica was asked to stop at `)])
        );
    });

    it('is void for a fault that has no usable record, whatever else the run shows', () => {
        const replica = Either.ofLeft<readonly string[], PublicationWorkloadRecoveredReplica>(['the record says unhealthy']);
        expect(judge({ sockets: { 'agent-2': SHORT_ABSENCE }, run: { state: 'failed' }, replica }))
            .toEqual({ outcome: 'unusable', runState: 'failed', issues: [`${VOID}the record says unhealthy`] });
    });

    it('is void where a page\'s row of its socket cannot be read, which could hide a drop', () => {
        const input = toVerdictInput({
            ...EXACT_RUN,
            extraRows: {
                ...toExtraRows({ 'agent-2': SHORT_ABSENCE }),
                'agent-3': [toDiagnosticRow('agent-3', STOP_AT + 20, 'ws.lifecycle', { kind: 'close', status: {} })]
            }
        });
        expect(computePublicationWorkloadReplicaFaultVerdict(input, Either.ofRight(REPLICA))).toMatchObject({
            outcome: 'unusable',
            issues: [`${VOID}a row of the server socket of agent-3 cannot be read`]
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
        expect(toPublicationWorkloadVerdictMarkdown(verdict)).toContain('for want of a reading of their clock against the API\'s: agent-3');
    });

    it('leaves evidence that can show no exact run unusable, where the fault itself is no reason to run again', () => {
        const verdict = judge({ sockets: { 'agent-2': SHORT_ABSENCE }, run: { stageCounters: { staged: 7 } } });
        expect(verdict.outcome).toBe('unusable');
        expect(JSON.stringify(verdict)).not.toContain('void');
    });
});

describe('publication workload replica fault record', () => {
    const PLANNED = { unit: REPLICA.unit, holdSeconds: 30, secondsAfterWindowOpens: 60 };
    /** As `18-fault-api-replica.sh` writes it. */
    const RECORD = { port: 8081, holdSeconds: 30, stopMode: 'graceful', outcome: 'recovered', ...REPLICA };

    it('reads the times of a replica that recovered', () => {
        expect(decodePublicationWorkloadReplicaFaultRecord(RECORD, PLANNED).right).toEqual(REPLICA);
    });

    it.each([
        ['an outcome other than recovered', { ...RECORD, outcome: 'unhealthy', healthyAtEpochMs: null }, 'the fault\'s record says unhealthy, not recovered'],
        ['no object', [], 'the fault\'s record states no outcome'],
        ['a step with no time', { ...RECORD, startedAtEpochMs: null }, 'the fault\'s record states no startedAtEpochMs'],
        ['another replica', { ...RECORD, unit: 'rallar-api-v1.service' }, 'the fault\'s record is of rallar-api-v1.service, held down for 30 s'],
        ['another hold', { ...RECORD, holdSeconds: 5 }, 'the fault\'s record is of rallar-api-v1-2.service, held down for 5 s']
    ])('refuses %s', (_name, record, issue) => {
        expect(decodePublicationWorkloadReplicaFaultRecord(record, PLANNED).left).toEqual([expect.stringContaining(issue)]);
    });
});
