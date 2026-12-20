export namespace ALOutboundRepairExpedite {
    export interface Input {
        /** Names work rows of this lane to its running batch, for one run each; does nothing while no batch runs. */
        readonly expedite: (effectIds: readonly string[]) => void;
        /** The most hints held back for the batch's next ordinary claims; one past it waits for its place. */
        readonly maxWaitingHints: number;
    }
}

/**
 * Moves a repair's own rows to the front of the lane's running batch (D1125): the hint row a committed gap NACK or
 * repair request raised, then the send rows that hint's run committed, so neither waits a batch.
 *
 * Ordinary claims are not starved, because what this names is bounded and ends:
 * - A hint is named only after a committed peer control, and at most one per ordinary claim: a hint committed while
 *   another was named since the batch's last ordinary claim began is held back, and named as the next one begins. An
 *   ordinary claim thus waits behind at most one hint, besides the control turns that already run before it (D947).
 * - Only a hint's run names sends: at most a page of them, its own (a paged request's follow-up hint is not named), and
 *   a send names nothing. The chain is hint, its sends, then the next ordinary claim.
 * Each row is named for one run: one that answers `retry` waits for the batch's release, as any claim does. The
 * batch's selection drops the hints still held back: the batch each one's commit owes claims it in its own place.
 */
export class ALOutboundRepairExpedite {
    private readonly input: ALOutboundRepairExpedite.Input;
    private readonly waitingHintEffectIds: string[] = [];
    private hintNamedSinceOrdinaryClaim = false;

    constructor(input: ALOutboundRepairExpedite.Input) {
        this.input = input;
    }

    /** After a peer control's admission settled: the hint its commit raised, or undefined when it raised none. */
    nameHint(effectId: string | undefined): void {
        if (effectId === undefined) {
            return;
        }
        if (!this.hintNamedSinceOrdinaryClaim) {
            this.hintNamedSinceOrdinaryClaim = true;
            this.input.expedite([effectId]);
        }
        else if (this.waitingHintEffectIds.length < this.input.maxWaitingHints) {
            this.waitingHintEffectIds.push(effectId);
        }
    }

    /** After a hint's run committed its repair dispatches. */
    nameSends(effectIds: readonly string[]): void {
        if (effectIds.length > 0) {
            this.input.expedite(effectIds);
        }
    }

    /** As a claim begins: after one the batch selected, not one named to it, the hint held back longest runs next. */
    startClaim(expedited: boolean): void {
        if (expedited) {
            return;
        }
        const next = this.waitingHintEffectIds.shift();
        this.hintNamedSinceOrdinaryClaim = next !== undefined;
        if (next !== undefined) {
            this.input.expedite([next]);
        }
    }

    /** As a batch selects its claims: what this held back belongs to that selection now. */
    startSelection(): void {
        this.waitingHintEffectIds.length = 0;
        this.hintNamedSinceOrdinaryClaim = false;
    }
}
