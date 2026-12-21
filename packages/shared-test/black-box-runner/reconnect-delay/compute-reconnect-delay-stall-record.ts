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

/** What a log error is about, by its text: the first kind that matches wins. */
export type ReconnectDelayStallErrorKind = 'app-inbox' | 'timeout' | 'pool-or-connection' | 'other';

/** During: from the pause to the unpause. After: from the unpause to the end of the observation. */
export type ReconnectDelayStallPhase = 'during' | 'after';

export interface ReconnectDelayStallLogError {
    /** `component/operation` of a JSON line with status error, or a top-level log line that names an error or failure. */
    readonly label: string;
    readonly kind: ReconnectDelayStallErrorKind;
    readonly phase: ReconnectDelayStallPhase;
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
    /** Every renewal sent from the pause to the unpause, answered or not. */
    readonly renewalSendsDuringStall: readonly number[];
    /** Renewals refused or failed from the pause on. */
    readonly renewalFailures: readonly ReconnectDelayStallRenewalFailure[];
    /** The process's lease-loss shutdown, when it logged one. */
    readonly healthShutdownAtEpochMs: number | null;
    /** Sockets this process closed from the pause on. */
    readonly socketCloses: readonly ReconnectDelayStallSocketClose[];
    /** Log errors from the pause to the end of the observation, in first-seen order. */
    readonly logErrors: readonly ReconnectDelayStallLogError[];
    readonly errorCountsByKind: Readonly<Record<ReconnectDelayStallPhase, ReconnectDelayStallErrorCounts>>;
}

export interface ReconnectDelayStallRenewalFailure {
    readonly sentAtEpochMs: number;
    readonly atEpochMs: number;
    /** `lease-lost`, or the thrown error's message. */
    readonly outcome: string;
}

export interface ReconnectDelayStallSocketClose {
    readonly atEpochMs: number;
    readonly sessionId: string;
}

export type ReconnectDelayStallErrorCounts = Readonly<Record<ReconnectDelayStallErrorKind, number>>;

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
    const logErrors = computeStallLogErrors(input.logText, input.window);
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
        renewalSendsDuringStall: input.events.filter((event) =>
            event.kind === 'renewal-sent' && event.atEpochMs >= pausedAtEpochMs && event.atEpochMs <= unpausedAtEpochMs
        ).map((event) => event.atEpochMs),
        renewalFailures: input.events.flatMap((event) =>
            event.kind === 'renewal-failed' && event.atEpochMs >= pausedAtEpochMs
                ? [{ sentAtEpochMs: event.sentAtEpochMs, atEpochMs: event.atEpochMs, outcome: event.outcome }]
                : []
        ),
        healthShutdownAtEpochMs: input.events.find((event) => event.kind === 'health-shutdown')?.atEpochMs ?? null,
        socketCloses: input.events.flatMap((event) =>
            event.kind === 'socket-close' && event.atEpochMs >= pausedAtEpochMs
                ? [{ atEpochMs: event.atEpochMs, sessionId: event.sessionId }]
                : []
        ),
        logErrors,
        errorCountsByKind: {
            during: computeStallErrorCounts(logErrors, 'during'),
            after: computeStallErrorCounts(logErrors, 'after')
        }
    };
}

function computeStallErrorCounts(
    logErrors: readonly ReconnectDelayStallLogError[],
    phase: ReconnectDelayStallPhase
): ReconnectDelayStallErrorCounts {
    const counts = { 'app-inbox': 0, 'pool-or-connection': 0, timeout: 0, other: 0 };
    for (const error of logErrors) {
        if (error.phase === phase) {
            counts[error.kind] += error.count;
        }
    }
    return counts;
}

function toStallRenewal(renewal: AnsweredRenewal | undefined): ReconnectDelayStallRenewal | null {
    return renewal === undefined ? null : {
        sentAtEpochMs: renewal.sentAtEpochMs,
        answeredAtEpochMs: renewal.atEpochMs,
        latencyMs: renewal.atEpochMs - renewal.sentAtEpochMs
    };
}

/** A top-level line naming an error or failure; code frames (`12 | ...`) and stack lines are left out. */
const TOP_LEVEL_ERROR_LINE = /^(?!\d+ \|)\S.*(?:error|failed|timed out|timeout)/i;
const MAX_LABEL_LENGTH = 120;
const ERROR_KINDS: readonly (readonly [ReconnectDelayStallErrorKind, RegExp])[] = [
    ['app-inbox', /app-inbox|AppInbox/],
    ['timeout', /timed out|timeout|canceling statement/i],
    ['pool-or-connection', /pool|ECONN|CONNECT|connection (?:refused|closed|terminated|ended)|terminating connection/i]
];

/** A line without its own time is timed by the last JSON line before it. */
function computeStallLogErrors(
    logText: string,
    window: ReconnectDelayStallWindow
): readonly ReconnectDelayStallLogError[] {
    const errors = new Map<string, ReconnectDelayStallLogError>();
    let lastAtEpochMs = 0;
    for (const line of logText.split('\n')) {
        const json = toTimedJsonLine(line);
        lastAtEpochMs = json?.atEpochMs ?? lastAtEpochMs;
        const label = json === null
            ? (TOP_LEVEL_ERROR_LINE.test(line) ? line.trim().slice(0, MAX_LABEL_LENGTH) : null)
            : (json.status === 'error' ? `${String(json.component)}/${String(json.operation)}` : null);
        if (label === null || lastAtEpochMs < window.pausedAtEpochMs || lastAtEpochMs > window.observedUntilEpochMs) {
            continue;
        }
        const phase = lastAtEpochMs <= window.unpausedAtEpochMs ? 'during' : 'after';
        const key = `${phase} ${label}`;
        const seen = errors.get(key);
        errors.set(key, {
            label,
            kind: seen?.kind ?? resolveStallErrorKind(json === null ? line : `${label} ${json.message}`),
            phase,
            count: (seen?.count ?? 0) + 1,
            firstAtEpochMs: seen?.firstAtEpochMs ?? lastAtEpochMs
        });
    }
    return [...errors.values()];
}

function resolveStallErrorKind(text: string): ReconnectDelayStallErrorKind {
    return ERROR_KINDS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';
}

interface TimedJsonLine {
    readonly atEpochMs: number;
    readonly status: unknown;
    readonly component: unknown;
    readonly operation: unknown;
    /** The line's error text, when it carries one. */
    readonly message: string;
}

function toTimedJsonLine(line: string): TimedJsonLine | null {
    if (!line.startsWith('{')) {
        return null;
    }
    try {
        const value = JSON.parse(line) as Partial<Record<keyof TimedJsonLine | 'error', unknown>>;
        return typeof value.atEpochMs === 'number'
            ? {
                atEpochMs: value.atEpochMs,
                status: value.status,
                component: value.component,
                operation: value.operation,
                message: JSON.stringify(value.error ?? '')
            }
            : null;
    }
    catch {
        return null;
    }
}
