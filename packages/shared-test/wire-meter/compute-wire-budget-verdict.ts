import { computeMessageBudgetReading } from './compute-message-budget-reading.ts';
import { computeRoomRenewalBudgetReading } from './compute-room-renewal-budget-reading.ts';
import type { WireFigures } from './compute-wire-figures.ts';
import type { WireBudgetReading, WireBudgetRunFigures } from './wire-budget-reading.ts';
import type { WireBudget } from './wire-budgets.ts';

export type WireBudgetOutcome = 'within' | 'exceeded' | 'not-measured';

export interface WireBudgetRun {
    readonly run: number;
    /** Not judged, whatever it wrote before it failed. */
    readonly failed: boolean;
    readonly windows: readonly WireFigures[];
}

export interface WireBudgetRunVerdict {
    readonly run: number;
    readonly outcome: WireBudgetOutcome;
    /** Why the run was not judged; undefined for one that was. */
    readonly refusal: string | undefined;
    /** Also of a refused run; undefined when it wrote no window the budget can be read from. */
    readonly figures: WireBudgetRunFigures | undefined;
}

export interface WireBudgetVerdict {
    readonly budget: WireBudget;
    readonly outcome: WireBudgetOutcome;
    readonly runs: readonly WireBudgetRunVerdict[];
}

const RUN_FAILED = 'it failed, see its log';

export function computeWireBudgetVerdict(budget: WireBudget, runs: readonly WireBudgetRun[]): WireBudgetVerdict {
    const runVerdicts = runs.map((run) => computeRunVerdict(budget, run));
    return { budget, outcome: computeOutcome(runVerdicts), runs: runVerdicts };
}

/** The limit stands above the highest recorded run, so every run is held to it and a median would hide one above it. */
function computeOutcome(runs: readonly WireBudgetRunVerdict[]): WireBudgetOutcome {
    if (runs.some(({ outcome }) => outcome === 'exceeded')) {
        return 'exceeded';
    }
    return runs.length > 0 && runs.every(({ outcome }) => outcome === 'within') ? 'within' : 'not-measured';
}

function computeRunVerdict(budget: WireBudget, { run, failed, windows }: WireBudgetRun): WireBudgetRunVerdict {
    const window = windows.find(({ workload }) => workload === budget.workload);
    const reading = window === undefined ? undefined : computeReading(budget, window);
    if (reading === undefined) {
        const refusal = failed ? RUN_FAILED : `it wrote no window "${budget.workload}" to read the budget from`;
        return { run, outcome: 'not-measured', refusal, figures: undefined };
    }

    const { figures } = reading;
    const isWithin = isWithinLimits(budget, figures);
    const refusal = failed
        ? RUN_FAILED
        : reading.refusal ??
            computePaceRefusal(budget, reading.unitsPerSecondByMember, isWithin) ??
            (isWithin ? reading.refusalToPass : undefined);
    return {
        run,
        outcome: refusal !== undefined ? 'not-measured' : isWithin ? 'within' : 'exceeded',
        refusal,
        figures
    };
}

/** Undefined when the window holds nobody the budget is for. */
function computeReading({ unit }: WireBudget, window: WireFigures): WireBudgetReading | undefined {
    return unit.kind === 'message'
        ? computeMessageBudgetReading(unit, window)
        : computeRoomRenewalBudgetReading(unit, window);
}

/** The conditions here and below name what must hold, so that a missing or broken number is refused. */
function isWithinLimits({ maximumBytes }: WireBudget, figures: WireBudgetRunFigures): boolean {
    const { wireBytesPerUnit, plainBytesPerUnit } = figures;
    return wireBytesPerUnit !== undefined && wireBytesPerUnit <= maximumBytes.wire &&
        (maximumBytes.plain === undefined ||
            (plainBytesPerUnit !== undefined && plainBytesPerUnit <= maximumBytes.plain));
}

function computePaceRefusal(
    { plausibleUnitsPerSecond: { minimum, minimumToExceed, maximum } }: WireBudget,
    unitsPerSecondByMember: readonly number[],
    isWithin: boolean
): string | undefined {
    const implausible = unitsPerSecondByMember.find((pace) => !(pace >= minimum && pace <= maximum));
    if (implausible !== undefined) {
        return `a member received ${implausible.toFixed(2)} a second, not ${minimum} to ${maximum}`;
    }
    return isWithin || unitsPerSecondByMember.every((pace) => pace >= minimumToExceed)
        ? undefined
        : `it was above the limit at fewer than ${minimumToExceed} a second, where the traffic the limit was set for can be too`;
}
