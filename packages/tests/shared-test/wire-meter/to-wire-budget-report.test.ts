import { expect, it } from 'vitest';

import type {
    WireBudgetRunFigures,
    WireBudgetVerdict
} from '@shared-test/wire-meter/compute-wire-budget-verdicts.ts';
import { toWireBudgetAnnotations, toWireBudgetReport } from '@shared-test/wire-meter/to-wire-budget-report.ts';

const FIGURES: WireBudgetRunFigures = {
    compression: 'server-default',
    messagesPerSecond: 10.25,
    wireBytesPerMessage: 99.4,
    plainBytesPerMessage: 512.4,
    wireBytesPerSecond: 1018.9,
    deflatedBytesPerMessage: 61.2,
    otherDeflatedBytesPerSecond: 391.6
};

function toVerdict(verdict: Pick<WireBudgetVerdict, 'outcome' | 'runs'>): WireBudgetVerdict {
    return {
        budget: {
            subject: 'What a guest receives, for each move',
            ruling: 'RW0',
            workload: 'game',
            role: 'guest',
            messageTopicId: 'game.move',
            maximumBytesPerMessage: 100,
            plausibleMessagesPerSecond: { minimum: 8, maximum: 15 }
        },
        ...verdict
    };
}

const EXCEEDED = toVerdict({
    outcome: 'exceeded',
    runs: [
        { run: 1, outcome: 'within', refusal: undefined, figures: FIGURES },
        { run: 2, outcome: 'exceeded', refusal: undefined, figures: { ...FIGURES, wireBytesPerMessage: 100.005 } },
        { run: 3, outcome: 'not-measured', refusal: 'it failed', figures: undefined }
    ]
});

it('names the verdict and the limit, and gives every run its figures', () => {
    const report = toWireBudgetReport([EXCEEDED]);

    expect(report).toContain('## EXCEEDED: What a guest receives, for each move');
    expect(report).toContain('At most 100 B on the wire for each in every run (RW0).');
    expect(report).toContain(
        '- Run 1: within; 99.4 B on the wire for each; 10.3 a second; 1019 B a second in all; ' +
            'compressed, 61 B for one alone and 392 B a second for everything else; ' +
            '512 B for each before compression; compression server-default.'
    );
    expect(report).toContain('- Run 3: NOT MEASURED; it failed.');
});

it('never prints a value above the limit as the limit', () => {
    expect(toWireBudgetReport([EXCEEDED])).toContain('- Run 2: EXCEEDED; 100.1 B on the wire for each;');
});

it('gives a refused run its reason and the figures of its window, also where no message came', () => {
    const report = toWireBudgetReport([toVerdict({
        outcome: 'not-measured',
        runs: [{
            run: 1,
            outcome: 'not-measured',
            refusal: 'it received too few',
            figures: {
                ...FIGURES,
                wireBytesPerMessage: undefined,
                plainBytesPerMessage: undefined,
                deflatedBytesPerMessage: undefined
            }
        }]
    })]);

    expect(report).toContain('- Run 1: NOT MEASURED; it received too few; - B on the wire for each;');
    expect(report).toContain('392 B a second for everything else');
});

it('gives each verdict an annotation of its own level, so that the run page tells them apart', () => {
    const toAnnotation = (outcome: WireBudgetVerdict['outcome']) => toWireBudgetAnnotations([{ ...EXCEEDED, outcome }]);

    expect(toAnnotation('exceeded')).toEqual([
        '::error title=Wire budget EXCEEDED::What a guest receives, for each move: ' +
        '99.4 B, 100.1 B, not measured of at most 100 B (RW0).'
    ]);
    expect(toAnnotation('not-measured')[0]).toMatch(/^::warning title=Wire budget NOT MEASURED::/u);
    expect(toAnnotation('within')[0]).toMatch(/^::notice title=Wire budget within::/u);
});
