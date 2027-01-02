/** Longer than a move usually takes to reach every page, so that the next page sees it before it sends its own. */
const turnMs = 700;

interface SeatTurnInput {
    /** When the move counts for the first time. */
    readonly from: number;
    /** The seats whose move the game still waits for, in their order. */
    readonly awaitedSeats: readonly number[];
    readonly seat: number;
}

/**
 * From when the page of this seat sends a move that every seat owes. Pages that send at the same instant would mostly
 * get in each other's way, so only the first awaited seat sends at once, and the next one moves up when its move is in.
 * A seat that stays away holds the others up only until their own turn.
 */
export function computeSeatTurn({ from, awaitedSeats, seat }: SeatTurnInput): number {
    return awaitedSeats[0] === seat ? from : from + seat * turnMs;
}
