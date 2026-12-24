import type { PublicationWorkloadReplicaFaultReport } from './compute-publication-workload-replica-fault-report.ts';

export function toPublicationWorkloadReplicaFaultLines(
    report: PublicationWorkloadReplicaFaultReport
): readonly string[] {
    const { stopRequestedAtEpochMs, droppedSessions, unplacedAgentIds } = report;
    return [
        '### The stopped replica',
        '',
        `\`${report.unit}\` was asked to stop at ${toTime(stopRequestedAtEpochMs)}, had stopped at ` +
        `${toTime(report.stoppedAtEpochMs)}, was started at ${toTime(report.startedAtEpochMs)} and was healthy at ` +
        `${toTime(report.healthyAtEpochMs)}. A dropped session was due back by ${
            toTime(report.reconnectDueAtEpochMs)
        }.`,
        '',
        '| Agent | Dropped session | After the stop | Away | Closings |',
        '| ----- | --------------- | -------------- | ---- | -------- |',
        ...droppedSessions.map(({ agentId, sessionId, closedAtEpochMs, awayMs, closings }) =>
            `| ${agentId} | ${sessionId ?? 'not named'} | ${closedAtEpochMs - stopRequestedAtEpochMs} ms | ` +
            `${awayMs === null ? 'not back' : `${awayMs} ms`} | ${closings} |`
        ),
        '',
        ...(unplacedAgentIds.length === 0 ? [] : [
            'Not known to have dropped or not, for want of a reading of their clock against the API\'s: ' +
            `${unplacedAgentIds.join(', ')}.`,
            ''
        ])
    ];
}

function toTime(epochMs: number): string {
    return new Date(epochMs).toISOString();
}
