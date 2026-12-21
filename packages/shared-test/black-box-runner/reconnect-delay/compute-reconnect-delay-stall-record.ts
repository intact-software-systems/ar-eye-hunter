import type { ReconnectProcessEvent } from './decode-reconnect-process-event.ts';

/** On the harness clock, which every API process on the harness's host shares. */
export interface ReconnectDelayStallWindow {
    /** When `docker pause` returned: from here the database answers nothing. */
    readonly pausedAtEpochMs: number;
    /** When `docker unpause` was issued. */
    readonly unpausedAtEpochMs: number;
    /** The end of the observation after the unpause: lease + margin + survivor poll. */
    readonly observedUntilEpochMs: number;
}

export interface ReconnectDelayStallRenewal {
    readonly sentAtEpochMs: number;
    readonly answeredAtEpochMs: number;
    readonly latencyMs: number;
}

export interface ReconnectDelayStallLogError {
    /** `component/operation` of a JSON line with status error, or the first line of an uncaught error. */
    readonly label: string;
    readonly count: number;
    readonly firstAtEpochMs: number;
}

export interface ReconnectDelayStallProcess {
    readonly port: number;
    /** The last renewal answered before the pause. */
    readonly renewalBefore: ReconnectDelayStallRenewal | null;
    /** A renewal sent before the unpause and answered after the pause; null when none was sent during the stall. */
    readonly renewalAcross: ReconnectDelayStallRenewal | null;
    /** The first renewal sent after the one across the stall, or after the unpause. */
    readonly renewalAfter: ReconnectDelayStallRenewal | null;
    /** The process's lease-loss shutdown, when it logged one. */
    readonly healthShutdownAtEpochMs: number | null;
    /** Log errors from the pause to the end of the observation, in first-seen order. */
    readonly logErrors: readonly ReconnectDelayStallLogError[];
}

export interface ComputeReconnectDelayStallProcessInput {
    readonly port: number;
    readonly window: ReconnectDelayStallWindow;
    readonly events: readonly ReconnectProcessEvent[];
    readonly logText: string;
}

type AnsweredRenewal = Extract<ReconnectProcessEvent, { kind: 'renewal-answered'; }>;

export function computeReconnectDelayStallProcess(
    input: ComputeReconnectDelayStallProcessInput
): ReconnectDelayStallProcess {
    const { pausedAtEpochMs, unpausedAtEpochMs } = input.window;
    const renewals = input.events.filter((event): event is AnsweredRenewal => event.kind === 'renewal-answered');
    const before = renewals.findLast((renewal) => renewal.atEpochMs < pausedAtEpochMs);
    const across = renewals.find((renewal) =>
        renewal.atEpochMs >= pausedAtEpochMs && renewal.sentAtEpochMs < unpausedAtEpochMs
    );
    const after = renewals.find((renewal) =>
        renewal.sentAtEpochMs >= Math.max(unpausedAtEpochMs, across?.atEpochMs ?? 0)
    );
    return {
        port: input.port,
        renewalBefore: toStallRenewal(before),
        renewalAcross: toStallRenewal(across),
        renewalAfter: toStallRenewal(after),
        healthShutdownAtEpochMs: input.events.find((event) => event.kind === 'health-shutdown')?.atEpochMs ?? null,
        logErrors: computeStallLogErrors(input.logText, input.window)
    };
}

function toStallRenewal(renewal: AnsweredRenewal | undefined): ReconnectDelayStallRenewal | null {
    return renewal === undefined ? null : {
        sentAtEpochMs: renewal.sentAtEpochMs,
        answeredAtEpochMs: renewal.atEpochMs,
        latencyMs: renewal.atEpochMs - renewal.sentAtEpochMs
    };
}

const UNCAUGHT_ERROR_LINE = /^\S.*Error\b/;
const MAX_LABEL_LENGTH = 120;

/** A line without its own time is timed by the last JSON line before it. */
function computeStallLogErrors(
    logText: string,
    window: ReconnectDelayStallWindow
): readonly ReconnectDelayStallLogError[] {
    const errors = new Map<string, { count: number; firstAtEpochMs: number; }>();
    let lastAtEpochMs = 0;
    for (const line of logText.split('\n')) {
        const json = toTimedJsonLine(line);
        lastAtEpochMs = json?.atEpochMs ?? lastAtEpochMs;
        const label = json === null
            ? (UNCAUGHT_ERROR_LINE.test(line) ? line.trim().slice(0, MAX_LABEL_LENGTH) : null)
            : (json.status === 'error' ? `${json.component}/${json.operation}` : null);
        if (label === null || lastAtEpochMs < window.pausedAtEpochMs || lastAtEpochMs > window.observedUntilEpochMs) {
            continue;
        }
        const seen = errors.get(label);
        errors.set(label, { count: (seen?.count ?? 0) + 1, firstAtEpochMs: seen?.firstAtEpochMs ?? lastAtEpochMs });
    }
    return [...errors].map(([label, seen]) => ({ label, ...seen }));
}

interface TimedJsonLine {
    readonly atEpochMs: number;
    readonly status: unknown;
    readonly component: unknown;
    readonly operation: unknown;
}

function toTimedJsonLine(line: string): TimedJsonLine | null {
    if (!line.startsWith('{')) {
        return null;
    }
    try {
        const value = JSON.parse(line) as Partial<Record<keyof TimedJsonLine, unknown>>;
        return typeof value.atEpochMs === 'number'
            ? {
                atEpochMs: value.atEpochMs,
                status: value.status,
                component: value.component,
                operation: value.operation
            }
            : null;
    }
    catch {
        return null;
    }
}
