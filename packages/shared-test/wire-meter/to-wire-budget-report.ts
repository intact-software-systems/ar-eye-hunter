import type {
    WireBudgetOutcome,
    WireBudgetRunFigures,
    WireBudgetRunVerdict,
    WireBudgetVerdict
} from './compute-wire-budget-verdicts.ts';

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
        const byRun = runs.map((run) =>
            run.outcome === 'not-measured' ? 'not measured' : formatWireBytes(run.figures?.wireBytesPerMessage)
        );
        return `::${ANNOTATION_LEVELS[outcome]} title=Wire budget ${HEADINGS[outcome]}::${budget.subject}: ` +
            `${byRun.join(', ')} of at most ${budget.maximumBytesPerMessage} B (${budget.ruling}).`;
    });
}

function toVerdictLines({ budget, outcome, runs }: WireBudgetVerdict): readonly string[] {
    return [
        `## ${HEADINGS[outcome]}: ${budget.subject}`,
        '',
        `At most ${budget.maximumBytesPerMessage} B on the wire for each in every run (${budget.ruling}).`,
        '',
        ...runs.map(toRunLine),
        ''
    ];
}

function toRunLine({ run, outcome, refusal, figures }: WireBudgetRunVerdict): string {
    const parts = [
        HEADINGS[outcome],
        ...(refusal === undefined ? [] : [refusal]),
        ...(figures === undefined ? [] : toFigureParts(figures))
    ];
    return `- Run ${run}: ${parts.join('; ')}.`;
}

function toFigureParts(figures: WireBudgetRunFigures): readonly string[] {
    return [
        `${formatWireBytes(figures.wireBytesPerMessage)} on the wire for each`,
        `${figures.messagesPerSecond.toFixed(1)} a second`,
        `${formatBytes(figures.wireBytesPerSecond)} a second in all`,
        `compressed, ${formatBytes(figures.deflatedBytesPerMessage)} for one alone and ` +
        `${formatBytes(figures.otherDeflatedBytesPerSecond)} a second for everything else`,
        `${formatBytes(figures.plainBytesPerMessage)} for each before compression`,
        `compression ${figures.compression}`
    ];
}

/** Rounded up, so that a value above a limit never reads as the limit. */
function formatWireBytes(byteLength: number | undefined): string {
    return byteLength === undefined ? '- B' : `${(Math.ceil(byteLength * 10) / 10).toFixed(1)} B`;
}

function formatBytes(byteLength: number | undefined): string {
    return byteLength === undefined ? '- B' : `${byteLength.toFixed(0)} B`;
}
