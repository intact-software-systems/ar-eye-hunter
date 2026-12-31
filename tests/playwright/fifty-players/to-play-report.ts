import type { GameFigures, PlayVerdict } from './compute-play-verdict.ts';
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
        '| Game | Rooms | Players | Actions | p50 | p95 | Worst | Longest pause between actions |',
        '| --- | --- | --- | --- | --- | --- | --- | --- |',
        ...verdict.games.map(toGameRow),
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
    const times = [figures.p50Ms, figures.p95Ms, figures.worstMs, figures.longestPauseMs]
        .map((timeMs) => timeMs === undefined ? 'none' : `${Math.round(timeMs)} ms`);
    return `| ${[figures.game, figures.rooms, figures.players, figures.actions, ...times].join(' | ')} |`;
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
