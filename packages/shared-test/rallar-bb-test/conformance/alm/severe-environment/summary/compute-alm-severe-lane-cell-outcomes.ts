import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import type { AlmSevereCellOutcome } from '../cells/alm-severe-cell-record.ts';
import { resolveAlmSevereCells, type AlmSevereCell } from '../cells/alm-severe-cells.ts';
import type { AlmSevereSummaryFile } from './decode-alm-severe-summary-file.ts';

export interface ComputeAlmSevereLaneCellOutcomesInput {
    readonly carrier: AlmConformanceCarrier;
    /** Of the condition over the carrier. */
    readonly askedRuns: number;
    readonly files: readonly Pick<AlmSevereSummaryFile, 'runId' | 'seed' | 'cells'>[];
}

/** What became of one of the lane's cells over the runs asked for; the four parts sum to them. */
export interface AlmSevereLaneCellOutcomes extends Pick<AlmSevereCell, 'scenarioKey' | 'feature'> {
    readonly askedRuns: number;
    readonly passed: number;
    readonly failed: readonly Readonly<{ runId: string; seed: number; reasons: readonly string[]; }>[];
    readonly notRun: readonly Readonly<{ runId: string; seed: number; reason: string; }>[];
    readonly withoutFile: number;
}

/** Every cell a run over the carrier has, of runs without a file too; files from before the cells record none. */
export function computeAlmSevereLaneCellOutcomes(
    { carrier, askedRuns, files }: ComputeAlmSevereLaneCellOutcomesInput
): readonly AlmSevereLaneCellOutcomes[] | 'not-recorded' {
    if (files.some(({ cells }) => cells === 'not-recorded')) {
        return 'not-recorded';
    }
    return resolveAlmSevereCells(carrier).map(({ scenarioKey, feature }) => {
        const outcomes = files.map(({ runId, seed, cells }) => ({
            runId,
            seed,
            outcome: toOutcome(cells, scenarioKey)
        }));
        return {
            scenarioKey,
            feature,
            askedRuns,
            passed: outcomes.filter(({ outcome }) => outcome.kind === 'passed').length,
            failed: outcomes.flatMap(({ outcome, ...run }) =>
                outcome.kind === 'failed' ? [{ ...run, reasons: outcome.reasons }] : []
            ),
            notRun: outcomes.flatMap(({ outcome, ...run }) =>
                outcome.kind === 'not-run' ? [{ ...run, reason: outcome.reason }] : []
            ),
            withoutFile: askedRuns - files.length
        };
    });
}

/** A cell its own run's file does not name is counted, and never left out. */
function toOutcome(cells: AlmSevereSummaryFile['cells'], scenarioKey: string): AlmSevereCellOutcome {
    const recorded = cells === 'not-recorded'
        ? undefined
        : cells.find((candidate) => candidate.scenarioKey === scenarioKey);
    return recorded?.outcome ?? { kind: 'not-run', reason: 'the file of the run does not name it' };
}
