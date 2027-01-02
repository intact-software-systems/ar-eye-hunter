import type { PublicationWorkloadPairPath } from './compute-publication-workload-connection-report.ts';
import type {
    PublicationWorkloadAgentRecording,
    PublicationWorkloadAlmLevels,
    PublicationWorkloadRecordings
} from './compute-publication-workload-recordings.ts';

const NOT_RECORDED = 'not recorded';

/** The figures' short form; each count's highest value is in the record. */
export function toPublicationWorkloadRecordingLines(
    recordings: PublicationWorkloadRecordings
): readonly string[] {
    return [
        '### Connections and counters',
        '',
        'What the pages recorded of themselves. None of it is judged.',
        '',
        ...toPairLines(recordings),
        '',
        ...toRoomEntryLines(recordings.roomEntries),
        '',
        'A connect holds the room join and no sign-in. Every agent\'s but the room owner\'s, the first publisher\'s, ' +
        'also holds the wait for one ready RTC peer.',
        '',
        '| Agent | Connect | Samples | Relayed | Most held | Oldest held | Most staged | Dropped, deferred, handed over | Rate limited, circuit open |',
        '| ----- | ------- | ------- | ------- | --------- | ----------- | ----------- | ------------------------------ | -------------------------- |',
        ...recordings.agents.map(toAgentRow)
    ];
}

/** A run passes with slow joins, so its summary states them. */
function toRoomEntryLines({ noted, ...all }: PublicationWorkloadRecordings['roomEntries']): readonly string[] {
    return [
        `Room joins: ${all.joins}, stated by ${all.agentsWithJoin} of ${all.agents} agents; ${all.answered503} answers of 503, asked again ${all.askedAgain} times; the longest ` +
        `join took ${all.longestJoinMs === null ? NOT_RECORDED : `${all.longestJoinMs} ms`}. ` +
        `Pages that came back into their room: ${all.returns} times.`,
        ...(noted.length === 0 ? [] : ['']),
        ...noted.map((agent) =>
            `- ${agent.agentId}: ${agent.answered503} answers of 503, asked again ${agent.askedAgain} times, longest ` +
            `join ${agent.longestJoinMs === null ? NOT_RECORDED : `${agent.longestJoinMs} ms`}, ` +
            `came back ${agent.returns} times`
        )
    ];
}

function toPairLines({ agents, pairs, unnamedSessions }: PublicationWorkloadRecordings): readonly string[] {
    if (agents.every(({ relayedBytes }) => relayedBytes === null)) {
        return [`Browser pairs over RTC: ${NOT_RECORDED}.`];
    }
    const pairsOf = (path: PublicationWorkloadPairPath) => pairs.filter((pair) => pair.path === path);
    const direct = pairsOf('direct');
    const relayed = pairsOf('relayed').length;
    const failed = pairsOf('failed').length;
    return [
        `Browser pairs over RTC: ${direct.length} direct at the last reading, ` +
        `${direct.filter(({ relayedAtSomeTime }) => relayedAtSomeTime).length} of them relayed at some time; ` +
        `${relayed} relayed; ${failed} failed; ${pairsOf('not-finished').length} not finished; ` +
        `${pairsOf('not-recorded').length} ${NOT_RECORDED}.`,
        `Pairs that could not connect directly: ${relayed + failed}, the relayed and the failed.`,
        ...(unnamedSessions.length === 0
            ? []
            : [`Sessions no agent named as its own, left out of the pairs: ${unnamedSessions.length}.`])
    ];
}

function toAgentRow(agent: PublicationWorkloadAgentRecording): string {
    const { connect, highestAlm: alm, highestCongestion: congestion, relayedBytes } = agent;
    return `| ${
        [
            agent.agentId,
            connect === null ? NOT_RECORDED : `${connect.durationMs} ms${connect.ok ? '' : ', failed'}`,
            agent.samples,
            relayedBytes === null ? NOT_RECORDED : `${relayedBytes} bytes`,
            alm === null ? NOT_RECORDED : toMostHeld(alm),
            alm === null ? NOT_RECORDED : `${alm.oldestAgeMs} ms`,
            alm === null ? NOT_RECORDED : alm.staged,
            congestion === null
                ? NOT_RECORDED
                : `${congestion.dropped}, ${congestion.deferred}, ${congestion.handedOver}`,
            congestion === null ? NOT_RECORDED : `${congestion.rateLimited}, ${congestion.circuitOpen}`
        ].join(' | ')
    } |`;
}

function toMostHeld({ admissions, bytes, tracks, overloaded }: PublicationWorkloadAlmLevels): string {
    return `${admissions} messages, ${bytes} bytes, ${tracks} tracks${overloaded ? ', overloaded' : ''}`;
}
