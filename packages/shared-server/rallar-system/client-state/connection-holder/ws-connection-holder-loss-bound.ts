/**
 * Within this long of a server's loss a survivor has found it lost and enqueued the closes of every socket it held. The
 * bound covers detection and enqueue only: AppInbox runs those closes after it, at its own pace.
 */
export const WS_CONNECTION_HOLDER_LOSS_BOUND_MS = 90_000;

/** The configured values the process that pairs them is built with; each has a different owner. */
export interface WsConnectionHolderLossBoundInputDto {
    /** The holder's liveness lease: its topology delivery stream's lease. */
    readonly holderLeaseMs: number;
    readonly lapseMarginMs: number;
    readonly pollIntervalMs: number;
    readonly streamRetireAfterLapseMs: number;
    readonly reservationLeaseMs: number;
}

export interface WsConnectionHolderLossBoundIssue {
    readonly code:
        | 'ws-connection-holder-loss-bound-exceeded'
        | 'ws-connection-holder-stream-retirement-within-reservation-lease';
    readonly message: string;
}

/**
 * A lost server's lease lapses up to one lease after the loss, reads `lapsed` one margin later, and a survivor's poll
 * finds it and enqueues its closes within one interval. Its stream is retired only after a late connect it accepted,
 * which runs inside one reservation lease of the lapse, has written the holder record that keeps the stream.
 */
export function validateWsConnectionHolderLossBound(
    input: WsConnectionHolderLossBoundInputDto
): readonly WsConnectionHolderLossBoundIssue[] {
    const enqueuedWithinMs = input.holderLeaseMs + input.lapseMarginMs + input.pollIntervalMs;
    return [
        ...(enqueuedWithinMs > WS_CONNECTION_HOLDER_LOSS_BOUND_MS
            ? [{
                code: 'ws-connection-holder-loss-bound-exceeded' as const,
                message:
                    `A survivor finds a lost server and enqueues its sockets' closes up to ${enqueuedWithinMs} ms ` +
                    `after it is lost (lease ${input.holderLeaseMs} ms + lapse margin ${input.lapseMarginMs} ms + ` +
                    `poll ${input.pollIntervalMs} ms), ` +
                    `past the ${WS_CONNECTION_HOLDER_LOSS_BOUND_MS} ms bound`
            }]
            : []),
        ...(input.streamRetireAfterLapseMs > input.reservationLeaseMs
            ? []
            : [{
                code: 'ws-connection-holder-stream-retirement-within-reservation-lease' as const,
                message:
                    `A lapsed stream retired ${input.streamRetireAfterLapseMs} ms after its lapse must wait longer ` +
                    `than the ${input.reservationLeaseMs} ms reservation lease`
            }])
    ];
}
