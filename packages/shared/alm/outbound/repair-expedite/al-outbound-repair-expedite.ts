export namespace ALOutboundRepairExpedite {
    export interface Input {
        /** Names work rows of this lane to its running batch, for one run each; does nothing while no batch runs. */
        readonly expedite: (effectIds: readonly string[]) => void;
        /** The most hints held back in one batch, and the most named once none of its ordinary claims is left. */
        readonly maxWaitingHints: number;
    }
}

/**
 * Moves a repair's own rows to the front of the lane's running batch (D1125): the hint row a committed gap NACK or
 * `al.control.repair.v3` raised, then the send rows that hint's run committed, so neither waits a batch. Nothing else
 * is named: an ack-timeout hint and a relay forward's re-send wait for their place as any committed row does.
 *
 * Ordinary claims, the ones the batch selected and runs one at a time, are not starved, because what this names is
 * bounded and ends. The bound is in rows, not messages:
 * - At most one hint is named per ordinary claim: a hint committed while another was named since the last ordinary
 *   claim began is held back, and named as the next one begins.
 * - A hint's run names the send rows of the dispatches it committed: one per prepared copy of each message it repairs,
 *   for at most a page of messages (a paged request's follow-up hint is not named), and a send names nothing.
 * So an ordinary claim waits behind at most one hint row and every send row that hint's run committed, besides the
 * control turns that already run before it (D947). Three kinds of claim are not ordinary. An expedited claim opens no
 * place. A selection's dequeued rows that admit as one group all begin with the selection, before any hint of the
 * batch is named, so none waits behind one; once no ordinary claim of the batch is left to begin, a hint is named at
 * once, at most `maxWaitingHints` of them in the batch. A claim whose lease the loop found lost never begins, so a hint
 * held for it waits for the batch's end.
 *
 * Each row is named for one run: one that answers `retry` waits for the batch's release, as any claim does. A batch's
 * selection drops the hints still held back, which the batch each one's commit owes claims in its own place, and opens
 * its first place. A hint named after the loop started a batch but before its selection ran is claimed by that batch
 * ahead of its first claim, so that claim can wait behind two hints: the selection is the first moment this sees.
 */
export class ALOutboundRepairExpedite {
    private readonly input: ALOutboundRepairExpedite.Input;
    private readonly waitingHintEffectIds: string[] = [];
    /** The hints named or held since the batch's selection: a request's second control names the same row again. */
    private readonly hintEffectIdsSinceSelection = new Set<string>();
    private hintNamedSinceOrdinaryClaim = false;
    private ordinaryClaimsLeft = 0;
    private hintsNamedPastOrdinaryClaims = 0;

    constructor(input: ALOutboundRepairExpedite.Input) {
        this.input = input;
    }

    /**
     * After a peer control's admission settled: the hint row a committed gap NACK or repair request raised, named once
     * per batch; undefined when it raised none.
     */
    expediteHint(effectId: string | undefined): void {
        if (effectId === undefined || this.hintEffectIdsSinceSelection.has(effectId)) {
            return;
        }
        this.hintEffectIdsSinceSelection.add(effectId);
        if (this.ordinaryClaimsLeft === 0) {
            this.expediteUnheldHint(effectId);
        }
        else if (!this.hintNamedSinceOrdinaryClaim) {
            this.hintNamedSinceOrdinaryClaim = true;
            this.input.expedite([effectId]);
        }
        else if (this.waitingHintEffectIds.length < this.input.maxWaitingHints) {
            this.waitingHintEffectIds.push(effectId);
        }
    }

    /** After a gap or repair hint's run committed its repair dispatches: their send rows. */
    expediteSends(effectIds: readonly string[]): void {
        if (effectIds.length > 0) {
            this.input.expedite(effectIds);
        }
    }

    /** As a claim that runs alone begins: after an ordinary one, the hint held back longest is named. */
    releaseHeldHint(claimExpedited: boolean): void {
        if (claimExpedited) {
            return;
        }
        this.ordinaryClaimsLeft = Math.max(0, this.ordinaryClaimsLeft - 1);
        const next = this.waitingHintEffectIds.shift();
        this.hintNamedSinceOrdinaryClaim = next !== undefined;
        if (next !== undefined) {
            this.input.expedite([next]);
        }
        if (this.ordinaryClaimsLeft === 0) {
            this.waitingHintEffectIds.splice(0).forEach((effectId) => this.expediteUnheldHint(effectId));
        }
    }

    /** As a batch selects its claims, `ordinaryClaimCount` of them run alone: what was held belongs to it now. */
    dropHeldHints(ordinaryClaimCount: number): void {
        this.waitingHintEffectIds.length = 0;
        this.hintEffectIdsSinceSelection.clear();
        this.hintNamedSinceOrdinaryClaim = false;
        this.ordinaryClaimsLeft = ordinaryClaimCount;
        this.hintsNamedPastOrdinaryClaims = 0;
    }

    private expediteUnheldHint(effectId: string): void {
        if (this.hintsNamedPastOrdinaryClaims < this.input.maxWaitingHints) {
            this.hintsNamedPastOrdinaryClaims += 1;
            this.input.expedite([effectId]);
        }
    }
}
