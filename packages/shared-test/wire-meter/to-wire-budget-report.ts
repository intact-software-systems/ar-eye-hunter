import type { WireBudgetOutcome, WireBudgetRunVerdict, WireBudgetVerdict } from './compute-wire-budget-verdict.ts';
import type { WireBudgetRunFigures } from './wire-budget-reading.ts';
import type { WireBudget } from './wire-budgets.ts';

const HEADINGS: Readonly<Record<WireBudgetOutcome, string>> = {
    within: 'within',
    exceeded: 'EXCEEDED',
    'not-measured': 'NOT MEASURED'
};

const ANNOTATION_LEVELS: Readonly<Record<WireBudgetOutcome, string>> = {
    within: 'notice',
    exceeded: 'error',
    'not-measured': 'warning'
};

export function toWireBudgetReport(verdicts: readonly WireBudgetVerdict[]): string {
    return ['# Wire budgets', '', ...verdicts.flatMap(toVerdictLines)].join('\n');
}

/** GitHub shows these on the page of the workflow run, each level with its own mark. */
export function toWireBudgetAnnotations(verdicts: readonly WireBudgetVerdict[]): readonly string[] {
    return verdicts.map(({ budget, outcome, runs }) => {
        const { wire, plain } = budget.maximumBytes;
        const toBytes = (wireBytes: string, plainBytes: string) =>
            plain === undefined ? wireBytes : `${wireBytes} (${plainBytes} before compression)`;
        const byRun = runs.map((run) =>
            run.outcome === 'not-measured'
                ? 'not measured'
                : toBytes(
                    formatLimitedBytes(run.figures?.wireBytesPerUnit),
                    formatLimitedBytes(run.figures?.plainBytesPerUnit)
                )
        );
        return `::${ANNOTATION_LEVELS[outcome]} title=Wire budget ${HEADINGS[outcome]}::${budget.subject}: ` +
            `${byRun.join(', ')} of at most ${toBytes(`${wire} B`, `${plain} B`)} (${budget.ruling}).`;
    });
}

function toVerdictLines({ budget, outcome, runs }: WireBudgetVerdict): readonly string[] {
    const { wire, plain } = budget.maximumBytes;
    const limits = `${wire} B on the wire${plain === undefined ? '' : ` and ${plain} B before compression`}`;
    return [
        `## ${HEADINGS[outcome]}: ${budget.subject}`,
        '',
        `At most ${limits} for each in every run (${budget.ruling}).`,
        '',
        ...runs.map((run) => toRunLine(budget, run)),
        ''
    ];
}

function toRunLine(budget: WireBudget, { run, outcome, refusal, figures }: WireBudgetRunVerdict): string {
    const parts = [
        HEADINGS[outcome],
        ...(refusal === undefined ? [] : [refusal]),
        ...(figures === undefined ? [] : toFigureParts(budget, figures))
    ];
    return `- Run ${run}: ${parts.join('; ')}.`;
}

function toFigureParts({ maximumBytes }: WireBudget, figures: WireBudgetRunFigures): readonly string[] {
    const formatPlainBytes = maximumBytes.plain === undefined ? formatBytes : formatLimitedBytes;
    return [
        `${formatLimitedBytes(figures.wireBytesPerUnit)} on the wire for each`,
        `${figures.unitsPerSecond.toFixed(1)} a second`,
        `${formatBytes(figures.wireBytesPerSecond)} a second in all`,
        `compressed, ${formatBytes(figures.deflatedBytesPerUnit)} for one alone and ` +
        `${formatBytes(figures.otherDeflatedBytesPerSecond)} a second for everything else`,
        `${formatPlainBytes(figures.plainBytesPerUnit)} for each before compression`,
        `compression ${figures.compression}`
    ];
}

/** Rounded up, so that a value above a limit never reads as the limit. */
function formatLimitedBytes(byteLength: number | undefined): string {
    return byteLength === undefined ? '- B' : `${(Math.ceil(byteLength * 10) / 10).toFixed(1)} B`;
}

function formatBytes(byteLength: number | undefined): string {
    return byteLength === undefined ? '- B' : `${byteLength.toFixed(0)} B`;
}
