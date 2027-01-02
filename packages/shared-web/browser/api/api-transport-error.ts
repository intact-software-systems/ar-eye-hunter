/** The connection failed before the server's whole answer came; the browser's own error stays as the cause. */
export class ApiTransportError extends TypeError {}

/**
 * For what a fetch, or reading the body of its answer, was rejected with. There, and nowhere else, a TypeError says
 * that the connection failed: one from making the request or from reading what it means is a fault of the page.
 */
export function toApiTransportError<Failure>(failure: Failure): Failure | ApiTransportError {
    return failure instanceof TypeError ? new ApiTransportError(failure.message, { cause: failure }) : failure;
}
