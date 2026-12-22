export interface ClientSessionGenerationVersionInput {
    /** The stored session's number, or null when the connect read no live session. */
    readonly sessionGenerationVersion: number | null;
    /** The close guard's number, or null when the read took no close-guard row. */
    readonly guardGenerationVersion: number | null;
}

/**
 * The one source of the number that orders a session's connection generations: one above every number the connect
 * read, so the connect that commits later holds the higher number whichever process and clock started it.
 */
export function computeClientSessionGenerationVersion(input: ClientSessionGenerationVersionInput): number {
    return Math.max(input.sessionGenerationVersion ?? 0, input.guardGenerationVersion ?? 0) + 1;
}
