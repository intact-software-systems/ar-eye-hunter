import { computeReceivedPerMessage } from './compute-received-per-message.ts';
import type { WireDirectionFigures, WireFigures, WireMemberFigures } from './compute-wire-figures.ts';
import type { WireBudget } from './wire-budgets.ts';

export type WireBudgetOutcome = 'within' | 'exceeded' | 'not-measured';

export interface WireBudgetRun {
    readonly run: number;
    /** Not judged, whatever it wrote before it failed. */
    readonly failed: boolean;
    readonly windows: readonly WireFigures[];
}

/** What the budget's member received in a run's window. A figure per message is undefined when none came. */
export interface WireBudgetRunFigures {
    readonly compression: string;
    readonly messagesPerSecond: number;
    /** Everything received, for each message. */
    readonly wireBytesPerMessage: number | undefined;
    readonly plainBytesPerMessage: number | undefined;
    readonly wireBytesPerSecond: number;
    /** The next two are derived: they say whether the messages or the traffic beside them grew. */
    readonly deflatedBytesPerMessage: number | undefined;
    readonly otherDeflatedBytesPerSecond: number;
}

export interface WireBudgetRunVerdict {
    readonly run: number;
    readonly outcome: WireBudgetOutcome;
    /** Why the run was not judged; undefined for one that was. */
    readonly refusal: string | undefined;
    /** Also of a refused run; undefined when it wrote no window of the budget's member. */
    readonly figures: WireBudgetRunFigures | undefined;
}

export interface WireBudgetVerdict {
    readonly budget: WireBudget;
    readonly outcome: WireBudgetOutcome;
    readonly runs: readonly WireBudgetRunVerdict[];
}

/**
 * The least part of what the recorded frames compress to that the connection must have counted. A count that missed bytes
 * would pass any limit. The recorder stamps a frame up to 60 ms after the proxy, so the frames at an edge of the window
 * can be in one count only: that took up to 1.7% off in the recorded windows. The smallest steady traffic beside the match
 * frames, the director's heartbeats, is over 4%, so a proxy that misses it is caught.
 */
const MINIMUM_SHARE_OF_DERIVED_BYTES = 0.97;

const RUN_FAILED = 'it failed, see its log';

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

function computeRunVerdict(budget: WireBudget, { run, failed, windows }: WireBudgetRun): WireBudgetRunVerdict {
    const window = windows.find(({ workload }) => workload === budget.workload);
    const member = window?.members.find(({ role }) => role === budget.role);
    if (window === undefined || member === undefined) {
        const refusal = failed ? RUN_FAILED : `it wrote no window "${budget.workload}" with a ${budget.role}`;
        return { run, outcome: 'not-measured', refusal, figures: undefined };
    }

    const figures = computeRunFigures(budget, window, member);
    const isWithin = figures.wireBytesPerMessage !== undefined &&
        figures.wireBytesPerMessage <= budget.maximumBytesPerMessage;
    const refusal = failed
        ? RUN_FAILED
        : computeCountRefusal(member.directions.received) ??
            computePaceRefusal(budget, figures.messagesPerSecond, isWithin);
    return {
        run,
        outcome: refusal !== undefined ? 'not-measured' : isWithin ? 'within' : 'exceeded',
        refusal,
        figures
    };
}

function computeRunFigures(
    { messageTopicId }: WireBudget,
    window: WireFigures,
    member: WireMemberFigures
): WireBudgetRunFigures {
    const { captured, connectionByteLength } = member.directions.received;
    const seconds = window.windowMs / 1000;
    const { messageCount, bytesPerMessage } = computeReceivedPerMessage([member], messageTopicId);
    return {
        compression: window.compression,
        messagesPerSecond: messageCount / seconds,
        wireBytesPerMessage: bytesPerMessage?.connection,
        plainBytesPerMessage: bytesPerMessage?.captured,
        wireBytesPerSecond: connectionByteLength / seconds,
        deflatedBytesPerMessage: bytesPerMessage?.alone,
        otherDeflatedBytesPerSecond: (captured.deflated - messageCount * (bytesPerMessage?.alone ?? 0)) / seconds
    };
}

/** The conditions here and below name what must hold, so that a missing or broken number is refused. */
function computeCountRefusal({ captured, connectionByteLength }: WireDirectionFigures): string | undefined {
    const isWhole = captured.deflated > 0 && connectionByteLength >= MINIMUM_SHARE_OF_DERIVED_BYTES * captured.deflated;
    return isWhole
        ? undefined
        : `the connection counted ${connectionByteLength} B and its frames compress to ${captured.deflated} B`;
}

/** The traffic beside the messages is shared by fewer of them in a slow run: that can explain a high figure, never a low one. */
function computePaceRefusal(
    { plausibleMessagesPerSecond: { minimum, maximum } }: WireBudget,
    messagesPerSecond: number,
    isWithin: boolean
): string | undefined {
    if (!(messagesPerSecond <= maximum)) {
        return `it received more than ${maximum} a second`;
    }
    return isWithin || messagesPerSecond >= minimum
        ? undefined
        : `it received fewer than ${minimum} a second, which can take unchanged traffic over the limit`;
}
