/**
 * The parks this process lost, in its memory since it started, whatever observer is wired: each retention of a pending
 * admission whose work-row write failed. It writes nothing anywhere.
 */
export class ALInboundParkLosses {
    #lostParks = 0;

    /** A park whose work-row write failed; the call that parked rethrows that failure. */
    recordLostPark(): void {
        this.#lostParks += 1;
    }

    getLostParks(): number {
        return this.#lostParks;
    }
}
