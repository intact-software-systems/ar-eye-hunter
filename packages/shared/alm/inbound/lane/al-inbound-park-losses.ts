/**
 * What this process's inbound owner lost, in its memory since it started, whatever observer is wired: each retention of
 * a pending admission whose work-row write failed, and each `identity-conflict` NACK it dropped: on the WS server because
 * the refused control's socket was not on this instance, on any carrier because the carrier could not take it, and each NACK of a
 * list the WS server refused (D1433) whose sender's socket was not on this instance. It writes nothing anywhere.
 */
export class ALInboundParkLosses {
    #lostParks = 0;
    #droppedIdentityConflictNacks = 0;
    #droppedUnreachableListNacks = 0;

    /** A park whose work-row write failed; the call that parked rethrows that failure. */
    recordLostPark(): void {
        this.#lostParks += 1;
    }

    getLostParks(): number {
        return this.#lostParks;
    }

    /** The NACK is best-effort and sent live only, so a NACK no socket or carrier takes is dropped: no row is written. */
    recordDroppedIdentityConflictNack(): void {
        this.#droppedIdentityConflictNacks += 1;
    }

    getDroppedIdentityConflictNacks(): number {
        return this.#droppedIdentityConflictNacks;
    }

    /** The WS server's NACK of a list that names nobody in the room (D1433), sent live only as well. */
    recordDroppedUnreachableListNack(): void {
        this.#droppedUnreachableListNacks += 1;
    }

    getDroppedUnreachableListNacks(): number {
        return this.#droppedUnreachableListNacks;
    }
}
