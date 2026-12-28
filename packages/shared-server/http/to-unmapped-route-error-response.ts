import { toDatabaseFailureResponse } from './database-failure-response.ts';

/** The application's answer to an error that no route mapped. The log holds the error itself. */
export function toUnmappedRouteErrorResponse(
    error: Error,
    context: { json(value: { readonly error: string; }, status?: number): Response; }
): Response {
    const databaseFailure = toDatabaseFailureResponse(context, error);
    if (databaseFailure !== undefined) {
        return databaseFailure;
    }
    console.error('A route failed unexpectedly', error);
    return context.json({ error: 'The request failed unexpectedly' }, 500);
}
