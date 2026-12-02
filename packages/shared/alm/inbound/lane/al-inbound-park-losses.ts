/**
 * What this process's inbound owner lost, in its memory since it started, whatever observer is wired: each retention of
 * a pending admission whose work-row write failed, and each `identity-conflict` NACK its WS server dropped because the
 * refused control's socket was not on this instance. It writes nothing anywhere.
 */
export class ALInboundParkLosses {
    #lostParks = 0;
    #droppedIdentityConflictNacks = 0;

    /** A park whose work-row write failed; the call that parked rethrows that failure. */
    recordLostPark(): void {
        this.#lostParks += 1;
    }

    getLostParks(): number {
        return this.#lostParks;
    }

    /** The NACK is sent live only, so with no socket here it is dropped: no row is written for it. */
    recordDroppedIdentityConflictNack(): void {
        this.#droppedIdentityConflictNacks += 1;
    }

    getDroppedIdentityConflictNacks(): number {
        return this.#droppedIdentityConflictNacks;
    }
}
