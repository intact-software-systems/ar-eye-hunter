import type { AlmSevereFigureSpread, AlmSevereNumberSpread } from './compute-alm-severe-figure-spread.ts';
import type {
    AlmSevereCellFigure,
    AlmSevereSummary,
    AlmSevereSummaryCell
} from './compute-alm-severe-summary.ts';

/** The runs behind the figures, and then one table per condition with a column per carrier. */
export function toAlmSevereSummaryMarkdown(summary: AlmSevereSummary): string {
    const { standing, joined, cells, rules, limits } = summary;
    return [
        '# Severe-environment summary',
        standing.kind === 'trial'
            ? toParagraphAndList('**A trial, and no baseline:**', standing.reasons)
            : 'Every recorded run may be part of a baseline.',
        toParagraphAndList('Joined:', [
            `main commit ${joined.mainCommit}`,
            `branch commit ${joined.commit}`,
            `entry limit ${joined.entryLimit.maxRoundTripMs} ms, API mode ${joined.apiMode}, ` +
            `record schema version ${joined.recordSchemaVersion}`
        ]),
        '## Runs',
        toRunsTable(cells),
        ...toRefusedRuns(cells),
        ...toLaneCells(cells),
        '## How to read the figures',
        toList([
            'A cell holds the median and, in brackets, the lowest and highest of its runs, where they differ. Where ' +
            'the runs of a cell had one seed, that is the spread within it.',
            ...rules,
            'A count that is 0 in every run of a table is left out of it. The JSON file holds every figure of every run.'
        ]),
        ...[...Map.groupBy(cells, ({ condition }) => condition)].flatMap(([condition, ofCondition]) => [
            `## ${condition}`,
            toConditionTable(ofCondition)
        ]),
        '## Limits of the runs',
        toList(limits)
    ].join('\n\n') + '\n';
}

function toRunsTable(cells: readonly AlmSevereSummaryCell[]): string {
    return toTable(
        ['Condition', 'Carrier', 'Asked for', 'Gave a record', 'Refused', 'Left no file', 'Seeds of the records'],
        cells.map(({ condition, carrier, runs }) => [
            condition,
            carrier,
            String(runs.asked),
            String(runs.recorded.length),
            String(runs.refused.length),
            String(runs.withoutFile),
            runs.recorded.length === 0 ? 'none' : runs.recorded.map(({ seed }) => seed).join(', ')
        ])
    );
}

function toRefusedRuns(cells: readonly AlmSevereSummaryCell[]): readonly string[] {
    const refused = cells.flatMap(({ runs }) => runs.refused);
    return refused.length === 0 ? [] : [toParagraphAndList(
        'Refused, and in no figure:',
        refused.map(({ runId, issues }) => `${runId}: ${issues.length} issues, the first: ${issues.at(0) ?? 'none'}`)
    )];
}

/** Every run that was asked for is in one of the counts. */
function toLaneCells(cells: readonly AlmSevereSummaryCell[]): readonly string[] {
    const recorded = cells.flatMap(({ condition, carrier, laneCells }) =>
        laneCells.map((laneCell) => ({ condition, carrier, laneCell }))
    );
    const reasons = recorded.flatMap(({ laneCell: { scenarioKey, failed, notRun } }) => [
        ...failed.map(({ runId, reasons }) => `${scenarioKey} failed in ${runId}: ${reasons.at(0) ?? 'no reason'}`),
        ...notRun.map(({ runId, reason }) => `${scenarioKey} was not run in ${runId}: ${reason}`)
    ]);
    return [
        '## The lane\'s cells',
        'A failed cell did not meet the limits the conformance lane gives it, which are set for a good network. That ' +
        'alone is no product bug. A pass says nothing of a stall, as a cell usually ends before the first one, and the ' +
        'rejoin after a reload has a good network again before the new document loads.',
        toTable(
            ['Condition', 'Carrier', 'Feature', 'Cell', 'Asked for', 'Passed', 'Failed', 'Not run', 'Left no file'],
            recorded.map(({ condition, carrier, laneCell }) => [
                condition,
                carrier,
                laneCell.feature,
                laneCell.scenarioKey,
                ...[
                    laneCell.askedRuns,
                    laneCell.passed,
                    laneCell.failed.length,
                    laneCell.notRun.length,
                    laneCell.withoutFile
                ].map(String)
            ])
        ),
        ...(reasons.length === 0 ? [] : [toList(reasons)])
    ];
}

function toConditionTable(cells: readonly AlmSevereSummaryCell[]): string {
    const figures = cells.find((cell) => cell.figures.length > 0)?.figures ?? [];
    const rows = figures.map((figure, index) => ({
        figure,
        spreads: cells.map((cell) => cell.figures.at(index))
    }));
    return toTable(
        ['Phase', 'Messages', 'Measure', ...cells.map(({ carrier }) => carrier)],
        rows
            .filter(({ figure, spreads }) => figure.unit !== 'count' || spreads.some(isSeen))
            .map(({ figure, spreads }) => [
                figure.phase,
                figure.messages === 'none' ? '' : figure.messages,
                figure.unit === 'ms' ? `${figure.measure}, ms` : figure.measure,
                ...spreads.map((ofCell) => ofCell === undefined ? 'no record' : toSpreadText(ofCell))
            ])
    );
}

function isSeen(figure: AlmSevereCellFigure | undefined): boolean {
    return figure !== undefined && figure.spread.values.some(({ value }) => value !== 0);
}

function toSpreadText({ spread, unit, use }: AlmSevereCellFigure): string {
    const toText = (value: number): string => unit === 'share' ? value.toFixed(3) : String(Math.round(value));
    return [
        ...(spread.numbers === 'none' ? [] : [toNumbersText(spread.numbers, toText)]),
        ...spread.others.map(({ kind, count }) => `${count} ${kind}`),
        ...toWithinSeedText(spread, toText),
        ...(use === 'reported-only' ? ['reported only, not for a gate'] : [])
    ].join('; ');
}

function toNumbersText({ median, lowest, highest }: AlmSevereNumberSpread, toText: (value: number) => string): string {
    return lowest === highest ? toText(median) : `${toText(median)} (${toText(lowest)} to ${toText(highest)})`;
}

/** Said only beside other seeds: the runs of one seed alone have their spread in the brackets. */
function toWithinSeedText(
    { withinSeeds, betweenSeeds }: AlmSevereFigureSpread,
    toText: (value: number) => string
): readonly string[] {
    const differing = withinSeeds.filter(({ lowest, highest }) => lowest !== highest);
    return betweenSeeds === 'fewer-than-two-seeds' || differing.length === 0 ? [] : [
        ...differing.map(({ seed, lowest, highest }) => `within seed ${seed} ${toText(lowest)} to ${toText(highest)}`),
        `between seeds ${toText(betweenSeeds.lowest)} to ${toText(betweenSeeds.highest)}`
    ];
}

function toTable(heading: readonly string[], rows: readonly (readonly string[])[]): string {
    return [heading, heading.map(() => '---'), ...rows]
        .map((cells) => `| ${cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |`)
        .join('\n');
}

function toParagraphAndList(paragraph: string, items: readonly string[]): string {
    return `${paragraph}\n\n${toList(items)}`;
}

function toList(items: readonly string[]): string {
    return items.map((item) => `- ${item}`).join('\n');
}
