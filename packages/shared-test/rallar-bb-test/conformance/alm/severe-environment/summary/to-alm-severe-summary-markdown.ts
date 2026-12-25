import type { AlmSevereFigureSpread, AlmSevereNumberSpread } from './compute-alm-severe-figure-spread.ts';
import type {
    AlmSevereCellFigure,
    AlmSevereSummary,
    AlmSevereSummaryCell
} from './compute-alm-severe-summary.ts';

/** One cell of the summary under the name its column has in the tables. */
interface Column {
    readonly side: string;
    readonly heading: string;
    readonly cell: AlmSevereSummaryCell;
}

/** The runs behind the figures, and then one table per condition with a column per carrier, and per side of each. */
export function toAlmSevereSummaryMarkdown(summary: AlmSevereSummary): string {
    const { standing, joined, sides, rules, limits } = summary;
    const columns = sides.flatMap(({ side, cells }) =>
        cells.map((cell): Column => ({ side, cell, heading: side === '' ? cell.carrier : `${cell.carrier}, ${side}` }))
    );
    return [
        '# Severe-environment summary',
        standing.kind === 'trial'
            ? toParagraphAndList('**A trial, and no baseline:**', standing.reasons)
            : 'Every run may be part of a baseline.',
        toParagraphAndList('Joined:', [
            `main commit ${joined.mainCommit}`,
            ...sides.map(({ side, commit }) => `branch commit${side === '' ? '' : ` of ${side}`} ${commit}`),
            `entry limit ${joined.entryLimit.maxRoundTripMs} ms, API mode ${joined.apiMode}, ` +
            `record schema version ${joined.recordSchemaVersion}`
        ]),
        '## Runs',
        toRunsTable(columns),
        ...toRefusedRuns(columns),
        ...toLaneCells(columns),
        '## How to read the figures',
        toList([
            'A cell holds the median and, in brackets, the lowest and highest of its runs, where they differ. Where ' +
            'the runs of a cell had one seed, that is the spread within it.',
            ...rules,
            'A count that is 0 in every run of a table is left out of it. The JSON file holds every figure of every run.'
        ]),
        ...[...Map.groupBy(columns, ({ cell }) => cell.condition)].flatMap(([condition, ofCondition]) => [
            `## ${condition}`,
            toConditionTable(ofCondition)
        ]),
        '## Limits of the runs',
        toList(limits)
    ].join('\n\n') + '\n';
}

function toRunsTable(columns: readonly Column[]): string {
    return toTable(
        ['Condition', 'Carrier', 'Asked for', 'Gave a record', 'Refused', 'Left no file', 'Seeds of the records'],
        columns.map(({ heading, cell: { condition, runs } }) => [
            condition,
            heading,
            String(runs.asked),
            String(runs.recorded.length),
            String(runs.refused.length),
            String(runs.withoutFile),
            runs.recorded.length === 0 ? 'none' : runs.recorded.map(({ seed }) => seed).join(', ')
        ])
    );
}

function toRefusedRuns(columns: readonly Column[]): readonly string[] {
    const refused = columns.flatMap(({ cell }) => cell.runs.refused);
    return refused.length === 0 ? [] : [toParagraphAndList(
        'Refused, and in no figure:',
        refused.map(({ runId, issues }) => `${runId}: ${issues.length} issues, the first: ${issues.at(0) ?? 'none'}`)
    )];
}

/** Of files that record cells; every run that was asked for is in one of the counts. */
function toLaneCells(columns: readonly Column[]): readonly string[] {
    const recorded = columns.flatMap(({ heading, cell: { condition, laneCells } }) =>
        laneCells === 'not-recorded' ? [] : laneCells.map((laneCell) => ({ condition, heading, laneCell }))
    );
    if (recorded.length === 0) {
        return [];
    }
    const reasons = recorded.flatMap(({ laneCell: { scenarioKey, failed, notRun } }) => [
        ...failed.map(({ runId, reasons }) => `${scenarioKey} failed in ${runId}: ${reasons.at(0) ?? 'no reason'}`),
        ...notRun.map(({ runId, reason }) => `${scenarioKey} was not run in ${runId}: ${reason}`)
    ]);
    return [
        '## The lane\'s cells',
        'A failed cell did not meet the limits the conformance lane gives it, which are set for a good network. That ' +
        'alone is no product bug.',
        toTable(
            ['Condition', 'Carrier', 'Feature', 'Cell', 'Asked for', 'Passed', 'Failed', 'Not run', 'Left no file'],
            recorded.map(({ condition, heading, laneCell }) => [
                condition,
                heading,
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

function toConditionTable(columns: readonly Column[]): string {
    const figures = columns.find(({ cell }) => cell.figures.length > 0)?.cell.figures ?? [];
    const rows = figures.map((figure, index) => ({
        figure,
        spreads: columns.map(({ cell }) => cell.figures.at(index))
    }));
    return toTable(
        ['Phase', 'Messages', 'Measure', ...columns.map(({ heading }) => heading)],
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

function toSpreadText({ spread, unit }: AlmSevereCellFigure): string {
    const toText = (value: number): string => unit === 'share' ? value.toFixed(3) : String(Math.round(value));
    return [
        ...(spread.numbers === 'none' ? [] : [toNumbersText(spread.numbers, toText)]),
        ...spread.others.map(({ kind, count }) => `${count} ${kind}`),
        ...toWithinSeedText(spread, toText)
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
