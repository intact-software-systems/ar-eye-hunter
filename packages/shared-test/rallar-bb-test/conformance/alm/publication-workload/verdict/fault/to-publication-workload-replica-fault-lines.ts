import type { PublicationWorkloadReplicaFaultReport } from './compute-publication-workload-replica-fault-report.ts';

export function toPublicationWorkloadReplicaFaultLines(
    report: PublicationWorkloadReplicaFaultReport
): readonly string[] {
    const { stopRequestedAtEpochMs, healthyAtEpochMs, reconnectDueAtEpochMs, droppedSessions, unplacedAgentIds } =
        report;
    return [
        '### The stopped replica',
        '',
        `\`${report.unit}\` was asked to stop at ${toTime(stopRequestedAtEpochMs)}, had stopped at ` +
        `${toTime(report.stoppedAtEpochMs)}, was started at ${toTime(report.startedAtEpochMs)}` +
        (healthyAtEpochMs === null || reconnectDueAtEpochMs === null
            ? '. It did not answer within the fault\'s health wait, so no session was due back by a time.'
            : ` and was healthy at ${toTime(healthyAtEpochMs)}. A dropped session was due back by ${
                toTime(reconnectDueAtEpochMs)
            }.`),
        '',
        '| Agent | Dropped session | After the stop | Away | Closings |',
        '| ----- | --------------- | -------------- | ---- | -------- |',
        ...droppedSessions.map(({ agentId, sessionId, closedAtEpochMs, awayMs, closings }) =>
            `| ${agentId} | ${sessionId ?? 'not named'} | ${closedAtEpochMs - stopRequestedAtEpochMs} ms | ` +
            `${awayMs === null ? 'not back' : `${awayMs} ms`} | ${closings} |`
        ),
        '',
        ...(unplacedAgentIds.length === 0 ? [] : [
            'Not known to have dropped or not, since their clock against the API\'s, or a row of their socket, ' +
            'cannot be read: ' +
            `${unplacedAgentIds.join(', ')}.`,
            ''
        ])
    ];
}

function toTime(epochMs: number): string {
    return new Date(epochMs).toISOString();
}
