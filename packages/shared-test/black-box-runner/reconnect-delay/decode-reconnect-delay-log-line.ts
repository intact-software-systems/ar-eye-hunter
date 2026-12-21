import { requireRecord } from '@shared/api/exact-object-decoding.ts';
import { Either, Try } from '@shared/resilience/Either.ts';

/** A JSON line an API process writes to its log, timed by that process's own clock. */
export interface ReconnectDelayLogLine {
    readonly atEpochMs: number;
    /** `component/operation` when the line's status is error; null otherwise. */
    readonly errorLabel: string | null;
    /** The line's `error` field as JSON text; `""` when it carries none. */
    readonly message: string;
}

/** Refuses a line that is not a JSON object with a numeric `atEpochMs`, such as a stack or code-frame line. */
export function decodeReconnectDelayLogLine(line: string): Either<Error, ReconnectDelayLogLine> {
    return line.startsWith('{')
        ? Try.compute(() => decodeReconnectDelayLogLineValue(JSON.parse(line)))
        : Either.ofLeft(new TypeError('Reconnect delay log line is not a JSON object'));
}

function decodeReconnectDelayLogLineValue(json: unknown): ReconnectDelayLogLine {
    const { atEpochMs, status, component, operation, error } = requireRecord(json, 'reconnect delay log line');
    if (typeof atEpochMs !== 'number') {
        throw new TypeError('Reconnect delay log line has no numeric atEpochMs');
    }
    return {
        atEpochMs,
        errorLabel: status === 'error' ? `${String(component)}/${String(operation)}` : null,
        message: JSON.stringify(error ?? '')
    };
}
