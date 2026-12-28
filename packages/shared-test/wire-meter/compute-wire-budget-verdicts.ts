import { computeReceivedPerMessage } from './compute-received-per-message.ts';
import type { WireFigures } from './compute-wire-figures.ts';
import type { WireBudget } from './wire-budgets.ts';

export type WireBudgetOutcome = 'within' | 'exceeded' | 'not-measured';

export interface WireBudgetRun {
    readonly run: number;
    /** Empty for a run that failed, whatever it wrote before. */
    readonly windows: readonly WireFigures[];
}

export interface MeasuredWireBudgetRun {
    readonly run: number;
    readonly outcome: Exclude<WireBudgetOutcome, 'not-measured'>;
    readonly wireBytesPerMessage: number;
    readonly plainBytesPerMessage: number;
    readonly messagesPerSecond: number;
}

export interface UnmeasuredWireBudgetRun {
    readonly run: number;
    readonly outcome: 'not-measured';
    readonly reason: string;
}

export type WireBudgetRunVerdict = MeasuredWireBudgetRun | UnmeasuredWireBudgetRun;

export interface WireBudgetVerdict {
    readonly budget: WireBudget;
    readonly outcome: WireBudgetOutcome;
    readonly runs: readonly WireBudgetRunVerdict[];
}

/**
 * The connection's bytes may lie this far below what the recorded frames compress to. More is a count that missed bytes,
 * which would pass any limit. In the recorded runs the two were within 1%.
 */
const MINIMUM_SHARE_OF_DERIVED_BYTES = 0.98;

export function computeWireBudgetVerdicts(
    budgets: readonly WireBudget[],
    runs: readonly WireBudgetRun[]
): readonly WireBudgetVerdict[] {
    return budgets.map((budget) => {
        const runVerdicts = runs.map((run) => computeRunVerdict(budget, run));
        return { budget, outcome: computeOutcome(runVerdicts), runs: runVerdicts };
    });
}

/** The limit stands above the highest recorded run, so every run is held to it and a median would hide one above it. */
function computeOutcome(runs: readonly WireBudgetRunVerdict[]): WireBudgetOutcome {
    if (runs.some(({ outcome }) => outcome === 'exceeded')) {
        return 'exceeded';
    }
    return runs.length > 0 && runs.every(({ outcome }) => outcome === 'within') ? 'within' : 'not-measured';
}

function computeRunVerdict(budget: WireBudget, { run, windows }: WireBudgetRun): WireBudgetRunVerdict {
    const toUnmeasured = (reason: string): UnmeasuredWireBudgetRun => ({ run, outcome: 'not-measured', reason });
    const window = windows.find(({ workload }) => workload === budget.workload);
    const member = window?.members.find(({ role }) => role === budget.role);
    if (window === undefined || member === undefined) {
        return toUnmeasured(`It failed, or wrote no window "${budget.workload}" with a ${budget.role}: see its log.`);
    }

    const { captured, connectionByteLength } = member.directions.received;
    if (connectionByteLength < MINIMUM_SHARE_OF_DERIVED_BYTES * captured.deflated) {
        return toUnmeasured(
            `The connection counted ${connectionByteLength} B, less than the ${captured.deflated} B its frames compress to.`
        );
    }

    const { messageCount, bytesPerMessage } = computeReceivedPerMessage([member], budget.messageTopicId);
    const messagesPerSecond = messageCount / (window.windowMs / 1000);
    const { minimum, maximum } = budget.plausibleMessagesPerSecond;
    if (bytesPerMessage === undefined || messagesPerSecond < minimum || messagesPerSecond > maximum) {
        return toUnmeasured(
            `It received ${messagesPerSecond.toFixed(1)} messages a second, outside ${minimum} to ${maximum}.`
        );
    }
    return {
        run,
        outcome: bytesPerMessage.connection > budget.maximumBytesPerMessage ? 'exceeded' : 'within',
        wireBytesPerMessage: bytesPerMessage.connection,
        plainBytesPerMessage: bytesPerMessage.captured,
        messagesPerSecond
    };
}
