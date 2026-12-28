/**
 * SQLSTATE: connection exception, insufficient resources, a server that shuts down or starts, system error. A canceled
 * statement (57014) is left out: a healthy server answers it too.
 */
const SERVER_FAILURE_SQLSTATE_PATTERN = /^(?:08|53|58)[0-9A-Z]{3}$|^57P[0-9A-Z]{2}$/;

/**
 * SQLSTATE: text too long, number or time out of range, text the encoding or jsonb refuses, a row or key beyond its
 * limit. The rest of class 22, such as a division by zero, is a fault of the statement.
 */
const VALUE_REFUSAL_SQLSTATES: ReadonlySet<string> = new Set(['22001', '22003', '22008', '22021', '22P05', '54000']);

/** Five digits or capitals with a digit among them, which no socket error code of that length has. */
const SQLSTATE_PATTERN = /^(?=.*[0-9])[0-9A-Z]{5}$/;

/** What postgres.js and the socket below it report when a connection fails. */
const CONNECTION_FAILURE_CODES: ReadonlySet<string> = new Set([
    'CONNECTION_CLOSED',
    'CONNECTION_DESTROYED',
    'CONNECTION_ENDED',
    'CONNECT_TIMEOUT',
    'EAI_AGAIN',
    'ECONNABORTED',
    'ECONNREFUSED',
    'ECONNRESET',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ENOTFOUND',
    'EPIPE',
    'ETIMEDOUT'
]);

/** Whether the failure speaks about the database or the way to it, which every statement shares; also when wrapped. */
export function isPostgresServerFailure(error: Error): boolean {
    return hasErrorCode(
        error,
        (code) => CONNECTION_FAILURE_CODES.has(code) || SERVER_FAILURE_SQLSTATE_PATTERN.test(code),
        new Set()
    );
}

/** Whether the database itself answered with this error, by its SQLSTATE; not for one that another error wraps. */
export function isPostgresError(error: Error): boolean {
    return 'code' in error && typeof error.code === 'string' && SQLSTATE_PATTERN.test(error.code);
}

/** Whether the database refused a value of the statement itself, which every repetition would send again. */
export function isPostgresValueRefusal(error: Error): boolean {
    return hasErrorCode(error, (code) => VALUE_REFUSAL_SQLSTATES.has(code), new Set());
}

/** Reads the error, its causes and the members of an aggregate; `visited` ends a cycle of causes. */
function hasErrorCode(error: Error, isMatch: (code: string) => boolean, visited: Set<Error>): boolean {
    if (visited.has(error)) {
        return false;
    }
    visited.add(error);
    if ('code' in error && typeof error.code === 'string' && isMatch(error.code)) {
        return true;
    }
    const inner = error instanceof AggregateError ? [error.cause, ...error.errors] : [error.cause];
    return inner.some((nested) => nested instanceof Error && hasErrorCode(nested, isMatch, visited));
}
