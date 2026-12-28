import type {
    WireBudgetOutcome,
    WireBudgetRunVerdict,
    WireBudgetVerdict
} from './compute-wire-budget-verdicts.ts';

const HEADINGS: Readonly<Record<WireBudgetOutcome, string>> = {
    within: 'Within',
    exceeded: 'EXCEEDED',
    'not-measured': 'NOT MEASURED'
};

export function toWireBudgetReport(verdicts: readonly WireBudgetVerdict[]): string {
    return ['# Wire budgets', '', ...verdicts.flatMap(toVerdictLines)].join('\n');
}

function toVerdictLines({ budget, outcome, runs }: WireBudgetVerdict): readonly string[] {
    return [
        `## ${HEADINGS[outcome]}: ${budget.subject}`,
        '',
        `At most ${budget.maximumBytesPerMessage} B on the wire in every run (${budget.ruling}).`,
        '',
        ...runs.map(toRunLine),
        ''
    ];
}

function toRunLine(verdict: WireBudgetRunVerdict): string {
    if (verdict.outcome === 'not-measured') {
        return `- Run ${verdict.run}: NOT MEASURED. ${verdict.reason}`;
    }
    const { run, outcome, wireBytesPerMessage, plainBytesPerMessage, messagesPerSecond } = verdict;
    return `- Run ${run}: ${outcome}, ${wireBytesPerMessage.toFixed(1)} B on the wire, ` +
        `${Math.round(plainBytesPerMessage)} B before compression, ${messagesPerSecond.toFixed(1)} messages a second`;
}
