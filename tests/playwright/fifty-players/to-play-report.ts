import type { AnswerFigures, GameFigures, MessageFigures, PlayVerdict } from './compute-play-verdict.ts';
import type { MachineRun } from './machine-run.ts';

/** The verdict as a short Markdown page. */
export function toPlayReport(verdict: PlayVerdict, runs: readonly MachineRun[]): string {
    const { plan, together } = verdict;
    return [
        `# ${plan.players} players at once: ${verdict.passed ? 'passed' : 'FAILED'}`,
        '',
        `Target: ${plan.target}. ${together.players} of ${plan.players} players were in play at the same moment for ` +
        `${(together.durationMs / 1000).toFixed(1)} s, of the ${plan.playSeconds} s asked for. An action had to show ` +
        `on the watching pages within ${plan.shownWithinMs / 1000} s. ${verdict.playersWhoActed} of ` +
        `${plan.players} players acted.`,
        '',
        '| Game | Rooms | Players | Actions | p50 | p95 | Worst | Longest pause between actions | Slowest room to fill |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
        ...verdict.games.map(toGameRow),
        '',
        '| Answers of the API | Count | p50 | p95 | Worst |',
        '| --- | --- | --- | --- | --- |',
        ...verdict.answers.map(toAnswerRow),
        '',
        '| Messages between players through the server | Arrived | Never arrived | p50 | p95 | Worst |',
        '| --- | --- | --- | --- | --- | --- |',
        ...verdict.messages.map(toMessageRow),
        '',
        '| Machine | Rooms | Players | Processors | Busy on average | Busiest moment |',
        '| --- | --- | --- | --- | --- | --- |',
        ...runs.toSorted((left, right) => left.machine - right.machine).map(toMachineRow),
        '',
        ...toList('Failures', verdict.failures),
        ...toList('Seen on the pages, without deciding the verdict', verdict.observations)
    ].join('\n');
}

function toGameRow(figures: GameFigures): string {
    const times = [figures.p50Ms, figures.p95Ms, figures.worstMs, figures.longestPauseMs, figures.slowestSeatedMs]
        .map(toTime);
    return `| ${[figures.game, figures.rooms, figures.players, figures.actions, ...times].join(' | ')} |`;
}

function toAnswerRow({ what, answers, p50Ms, p95Ms, worstMs }: AnswerFigures): string {
    return `| ${[what, answers, ...[p50Ms, p95Ms, worstMs].map(toTime)].join(' | ')} |`;
}

function toMessageRow({ what, arrivals, neverArrived, p50Ms, p95Ms, worstMs }: MessageFigures): string {
    return `| ${[what, arrivals, neverArrived, ...[p50Ms, p95Ms, worstMs].map(toTime)].join(' | ')} |`;
}

function toTime(timeMs: number | undefined): string {
    return timeMs === undefined ? 'none' : `${Math.round(timeMs)} ms`;
}

function toMachineRow({ machine, machineCount, rooms, processorLoad }: MachineRun): string {
    const players = rooms.reduce((sum, room) => sum + room.players, 0);
    const shares = [processorLoad.averageBusyShare, processorLoad.highestBusyShare]
        .map((share) => `${Math.round(share * 100)} %`);
    return `| ${
        [`${machine} of ${machineCount}`, rooms.length, players, processorLoad.processors, ...shares].join(' | ')
    } |`;
}

function toList(title: string, entries: readonly string[]): readonly string[] {
    return [`## ${title}`, '', ...(entries.length === 0 ? ['None.'] : entries.map((entry) => `- ${entry}`)), ''];
}
