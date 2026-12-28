import { isPostgresError, isPostgresServerFailure, isPostgresValueRefusal } from '../postgres/postgres-failure.ts';

export interface DatabaseRouteFailure {
    readonly status: 400 | 500 | 503;
    readonly code: string;
    readonly error: string;
}

/**
 * What a route answers for an error of its database: 503 while it cannot be reached, which a client waits out; 400 for
 * a value it refuses, which only the caller can change; 500 for any other. An error with a status of its own was
 * already judged and is left to its route.
 */
export function toDatabaseRouteFailure(error: Error): DatabaseRouteFailure | undefined {
    if ('status' in error) {
        return undefined;
    }
    if (isPostgresServerFailure(error)) {
        return { status: 503, code: 'database-unavailable', error: 'The service is temporarily unavailable' };
    }
    if (!isPostgresError(error)) {
        return undefined;
    }
    return isPostgresValueRefusal(error)
        ? { status: 400, code: 'database-value-refused', error: 'The request holds a value that cannot be stored' }
        : { status: 500, code: 'database-failed', error: 'The request failed unexpectedly' };
}

/** The answer to an error of the database, logged when it is a fault of the server; undefined for any other error. */
export function toDatabaseFailureResponse(
    context: { json(value: { readonly error: string; readonly code: string; }, status?: number): Response; },
    error: Error
): Response | undefined {
    const failure = toDatabaseRouteFailure(error);
    if (failure === undefined) {
        return undefined;
    }
    if (failure.status === 500) {
        console.error('A route failed on its database', error);
    }
    return context.json({ error: failure.error, code: failure.code }, failure.status);
}
