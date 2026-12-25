import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import type { AlmSevereConditionName } from '../create-alm-severe-conditions.ts';
import type { AlmSevereStanding } from '../run/compute-alm-severe-standing.ts';
import { computeAlmSevereFigureSpread, type AlmSevereFigureSpread } from './compute-alm-severe-figure-spread.ts';
import {
    computeAlmSevereLaneCellOutcomes,
    type AlmSevereLaneCellOutcomes
} from './compute-alm-severe-lane-cell-outcomes.ts';
import {
    ALM_SEVERE_FIGURE_RULES,
    ALM_SEVERE_UNTIL_NORMAL_MEASURES,
    computeAlmSevereRunFigures,
    type AlmSevereRunFigure
} from './compute-alm-severe-run-figures.ts';
import {
    decodeAlmSevereSummaryFile,
    type AlmSevereSummaryFile,
    type AlmSevereSummaryRefusedRun,
    type AlmSevereSummaryRun,
    type AlmSevereSummarySetup
} from './decode-alm-severe-summary-file.ts';
import { validateAlmSevereJoinableFiles } from './validate-alm-severe-joinable-files.ts';

/** One side of a comparison, or the whole of a summary that compares nothing. */
export interface AlmSevereSummarySideInput {
    /** Empty for a summary of one side. */
    readonly side: string;
    /** Each cell once. A run that ended without a file is known from here alone. */
    readonly asked: readonly AlmSevereAskedRuns[];
    readonly files: readonly Readonly<{ path: string; content: ApiJsonValue; }>[];
}

export interface AlmSevereSummaryCellName {
    readonly condition: AlmSevereConditionName;
    readonly carrier: AlmConformanceCarrier;
}

export interface AlmSevereAskedRuns extends AlmSevereSummaryCellName {
    readonly runs: number;
}

export interface AlmSevereSummary {
    readonly schemaVersion: 1;
    /** A trial when any of its runs is, with every reason once. */
    readonly standing: AlmSevereStanding;
    /** What every file joined here states alike. */
    readonly joined:
        & Pick<AlmSevereSummarySetup, 'entryLimit' | 'serverSettings' | 'stream' | 'apiMode'>
        & Readonly<{ mainCommit: string; recordSchemaVersion: number; }>;
    /** How a figure is made of a run, and a spread of the runs. */
    readonly rules: readonly string[];
    /** Of the runs, each once. */
    readonly limits: readonly string[];
    readonly sides: readonly AlmSevereSummarySide[];
}

export interface AlmSevereSummarySide {
    readonly side: string;
    readonly commit: string | 'no-file';
    /** In the order they were asked for. */
    readonly cells: readonly AlmSevereSummaryCell[];
}

export interface AlmSevereSummaryCell extends AlmSevereSummaryCellName {
    readonly runs: Readonly<{
        asked: number;
        /** The runs the figures are of. */
        recorded: readonly Readonly<{ runId: string; seed: number; }>[];
        refused: readonly Readonly<{ runId: string; seed: number; issues: readonly string[]; }>[];
        withoutFile: number;
    }>;
    /** Empty where no run gave a record. */
    readonly figures: readonly AlmSevereCellFigure[];
    /** The lane's own cells, which every run has after its stream. */
    readonly laneCells: readonly AlmSevereLaneCellOutcomes[];
}

export interface AlmSevereCellFigure extends Omit<AlmSevereRunFigure, 'value'> {
    /** A comparison may take a `reported-only` figure for no gain and no loss. */
    readonly use: 'may-judge' | 'reported-only';
    readonly spread: AlmSevereFigureSpread;
}

interface DecodedSide extends Pick<AlmSevereSummarySideInput, 'side' | 'asked'> {
    readonly files: readonly AlmSevereSummaryFile[];
}

const SPREAD_RULES: readonly string[] = [
    'A median is by nearest rank, so it is a value one of the runs had. A result that is no number is counted by its ' +
    'word beside the numbers, and is in no median.',
    'The spread within a seed is between runs of one schedule of stalls; the spread between seeds is between the medians ' +
    'of the seeds.'
];

/** The left names everything that keeps the files from being one summary; nothing is left out of one instead. */
export function computeAlmSevereSummary(
    inputs: readonly AlmSevereSummarySideInput[]
): Either<readonly string[], AlmSevereSummary> {
    const decoded = inputs.map(({ side, asked, files }) => ({
        side,
        asked,
        files: files.map(({ path, content }) =>
            decodeAlmSevereSummaryFile(content).mapLeft((issues) => issues.map((issue) => `${path}: ${issue}`))
        )
    }));
    const unreadable = decoded.flatMap(({ files }) => EitherCollectors.toListFoldLefts(files).flat());
    if (unreadable.length > 0) {
        return Either.ofLeft(unreadable);
    }
    const sides = decoded.map(({ files, ...side }): DecodedSide => ({
        ...side,
        files: EitherCollectors.toListFoldRights(files)
    }));
    const issues = [...validateAlmSevereJoinableFiles(sides), ...sides.flatMap(validateAskedRuns)];
    const files = sides.flatMap((side) => side.files);
    if (issues.length > 0 || files.length === 0) {
        return Either.ofLeft(issues.length > 0 ? issues : ['no run file is given']);
    }
    return Either.ofRight(createSummary(sides, files));
}

function validateAskedRuns({ side, asked, files }: DecodedSide): readonly string[] {
    const where = side === '' ? '' : ` on the side ${side}`;
    const names = asked.map(toCellName);
    const unasked = new Set(files.map((file) => toCellName(toCell(file))).filter((name) => !names.includes(name)));
    return [
        ...[...unasked].map((name) => `how many runs of ${name} were asked for is not stated${where}`),
        ...names.filter((name, index) => names.indexOf(name) !== index)
            .map((name) => `how many runs of ${name} were asked for is stated twice${where}`),
        ...asked.flatMap((cell) => {
            const given = files.filter((file) => toCellName(toCell(file)) === toCellName(cell)).length;
            return given > cell.runs
                ? [`${toCellName(cell)} has ${given} files${where}, more than the ${cell.runs} runs asked for`]
                : [];
        })
    ];
}

function createSummary(sides: readonly DecodedSide[], files: readonly AlmSevereSummaryFile[]): AlmSevereSummary {
    const [{ schemaVersion, build, entryLimit, serverSettings, stream, apiMode }] = files;
    const runs = files.filter(isRun);
    const refusalReasons = toDistinct(
        runs.flatMap(({ measures }) =>
            measures.deliveries.flatMap(({ missing }) => missing.refused.map(({ reason }) => reason))
        )
    ).toSorted();
    return {
        schemaVersion: 1,
        standing: computeStanding(runs),
        joined: {
            mainCommit: build.mainCommit,
            recordSchemaVersion: schemaVersion,
            entryLimit,
            serverSettings,
            stream,
            apiMode
        },
        rules: [toSeedRule(runs), ...SPREAD_RULES, ...ALM_SEVERE_FIGURE_RULES],
        limits: toDistinct(runs.flatMap(({ limits }) => limits)),
        sides: sides.map((side) => ({
            side: side.side,
            commit: side.files.at(0)?.build.commit ?? 'no-file',
            cells: side.asked.map((asked) => computeCell(asked, side.files, refusalReasons))
        }))
    };
}

function computeCell(
    { condition, carrier, runs: asked }: AlmSevereAskedRuns,
    files: readonly AlmSevereSummaryFile[],
    refusalReasons: readonly string[]
): AlmSevereSummaryCell {
    const ofCell = files
        .filter((file) => toCellName(toCell(file)) === toCellName({ condition, carrier }))
        .toSorted((left, right) => left.seed - right.seed || left.runId.localeCompare(right.runId));
    const recorded = ofCell.filter(isRun);
    const refused = ofCell.filter((file): file is AlmSevereSummaryRefusedRun => !isRun(file));
    const byRun = recorded.map((run) => computeAlmSevereRunFigures(run, refusalReasons));
    const [first = []] = byRun;
    return {
        condition,
        carrier,
        runs: {
            asked,
            recorded: recorded.map(({ runId, seed }) => ({ runId, seed })),
            refused: refused.map(({ runId, seed, issues }) => ({ runId, seed, issues })),
            withoutFile: asked - ofCell.length
        },
        figures: first.map(({ phase, messages, measure, unit }, index) => ({
            phase,
            messages,
            measure,
            unit,
            use: carrier === 'ws' && ALM_SEVERE_UNTIL_NORMAL_MEASURES.includes(measure) ? 'reported-only' : 'may-judge',
            spread: computeAlmSevereFigureSpread(
                recorded.map(({ runId, seed }, run) => ({ runId, seed, value: byRun[run][index].value }))
            )
        })),
        laneCells: computeAlmSevereLaneCellOutcomes({ carrier, askedRuns: asked, files: ofCell })
    };
}

function computeStanding(runs: readonly AlmSevereSummaryRun[]): AlmSevereStanding {
    const reasons = toDistinct(runs.flatMap(({ standing }) => standing.kind === 'trial' ? standing.reasons : []));
    return reasons.length === 0 ? { kind: 'may-be-baseline' } : { kind: 'trial', reasons };
}

function toSeedRule(runs: readonly AlmSevereSummaryRun[]): string {
    const seeds = toDistinct(runs.map(({ seed }) => seed)).toSorted((left, right) => left - right);
    return `The runs drew their stalls from ${seeds.length === 1 ? 'the seed' : 'the shared seeds'} ${
        seeds.join(', ')
    }: ` +
        'every spread here is the spread over those schedules, and not over all a network could have.';
}

function isRun(file: AlmSevereSummaryFile): file is AlmSevereSummaryRun {
    return file.kind === 'run';
}

function toCell({ condition, carrier }: AlmSevereSummarySetup): AlmSevereSummaryCellName {
    return { condition: condition.name, carrier };
}

function toCellName({ condition, carrier }: AlmSevereSummaryCellName): string {
    return `${condition}/${carrier}`;
}

function toDistinct<T>(values: readonly T[]): readonly T[] {
    return [...new Set(values)];
}
