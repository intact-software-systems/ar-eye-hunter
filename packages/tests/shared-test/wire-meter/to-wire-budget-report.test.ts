import { expect, it } from 'vitest';

import type { WireBudgetVerdict } from '@shared-test/wire-meter/compute-wire-budget-verdict.ts';
import { toWireBudgetAnnotations, toWireBudgetReport } from '@shared-test/wire-meter/to-wire-budget-report.ts';
import type { WireBudgetRunFigures } from '@shared-test/wire-meter/wire-budget-reading.ts';

const FIGURES: WireBudgetRunFigures = {
    compression: 'server-default',
    unitsPerSecond: 10.25,
    wireBytesPerUnit: 99.4,
    plainBytesPerUnit: 512.4,
    wireBytesPerSecond: 1018.9,
    deflatedBytesPerUnit: 61.2,
    otherDeflatedBytesPerSecond: 391.6
};

function toVerdict(verdict: Pick<WireBudgetVerdict, 'outcome' | 'runs'>): WireBudgetVerdict {
    return {
        budget: {
            subject: 'What a guest receives, for each move',
            ruling: 'RW0',
            workload: 'game',
            unit: { kind: 'message', role: 'guest', topicId: 'game.move' },
            maximumBytes: { wire: 100, plain: undefined },
            plausibleUnitsPerSecond: { minimum: 7, minimumToExceed: 8, maximum: 15 }
        },
        ...verdict
    };
}

const EXCEEDED = toVerdict({
    outcome: 'exceeded',
    runs: [
        { run: 1, outcome: 'within', refusal: undefined, figures: FIGURES },
        { run: 2, outcome: 'exceeded', refusal: undefined, figures: { ...FIGURES, wireBytesPerUnit: 100.005 } },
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

it('gives a refused run its reason and the figures of its window, also where no message came', () => {
    const report = toWireBudgetReport([toVerdict({
        outcome: 'not-measured',
        runs: [{
            run: 1,
            outcome: 'not-measured',
            refusal: 'it received too few',
            figures: {
                ...FIGURES,
                wireBytesPerUnit: undefined,
                plainBytesPerUnit: undefined,
                deflatedBytesPerUnit: undefined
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

it('states a limit before compression and holds every run beside it, never rounded down to the limit', () => {
    const verdict: WireBudgetVerdict = {
        ...EXCEEDED,
        budget: { ...EXCEEDED.budget, maximumBytes: { wire: 100, plain: 512 } }
    };

    const report = toWireBudgetReport([verdict]);
    expect(report).toContain('At most 100 B on the wire and 512 B before compression for each in every run (RW0).');
    expect(report).toContain('512.4 B for each before compression');
    expect(toWireBudgetAnnotations([verdict])).toEqual([
        '::error title=Wire budget EXCEEDED::What a guest receives, for each move: 99.4 B (512.4 B before compression), ' +
        '100.1 B (512.4 B before compression), not measured of at most 100 B (512 B before compression) (RW0).'
    ]);
});
