export interface MachineReadiness {
    /** The start all machines were given, or null for a machine that plays alone. */
    readonly startAtEpochMs: number | null;
    readonly readyAtEpochMs: number;
}

/**
 * When this machine's window opens: exactly the given start, however late its timer wakes it, so that machines ready in
 * time share one window. Undefined for a machine that was not ready by then, which must not play.
 */
export function computeWindowStart({ startAtEpochMs, readyAtEpochMs }: MachineReadiness): number | undefined {
    if (startAtEpochMs === null) {
        return readyAtEpochMs;
    }
    return readyAtEpochMs <= startAtEpochMs ? startAtEpochMs : undefined;
}
