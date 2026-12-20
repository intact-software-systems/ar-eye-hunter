import type { ALOutboundDurableEffect } from '../admission/al-outbound-admission-store.ts';

export namespace ALOutboundRepairExpedite {
    export interface Input {
        /** Names work rows of this lane to its running batch, for one run each; does nothing while no batch runs. */
        readonly expedite: (effectIds: readonly string[]) => void;
        /** The most hints held back in one batch for its ordinary claims to name, one as each begins. */
        readonly maxHeldHints: number;
        /** The most hints named at once in one batch once none of its ordinary claims is left to begin. */
        readonly maxHintsPastOrdinaryClaims: number;
    }

    /** A claim that runs alone, as it begins. */
    export interface BegunClaim<TPrepared> {
        /** Whether `expedite()` claimed it: an expedited claim opens no place. */
        readonly expedited: boolean;
        /** The work it runs; undefined when none could be read. A gap or repair request's hint fills its own place. */
        readonly payload: ALOutboundDurableEffect<TPrepared> | undefined;
    }
}

/**
 * Moves a repair's own rows to the front of the lane's running batch (D1125): the hint row a committed gap NACK or
 * `al.control.repair.v3` wrote, then the send rows a gap or repair request's hint's run committed, so neither waits a
 * batch. Nothing else is named: an ack-timeout hint and a relay forward's re-send wait for their place as any committed
 * row does. A hint row is named only by the commit that wrote it, so a request's second control names nothing.
 *
 * Ordinary claims, the ones the batch selected and runs one at a time, are not starved, because what this names is
 * bounded and ends. The bound is in rows, not messages:
 * - Each ordinary claim opens one place. Its run fills the place when it is a gap or repair request's hint, whose sends
 *   this names; otherwise the place takes the hint held back longest, or the first hint committed once it began.
 *   Every other hint is held back for a later place.
 * - A hint's run names the send rows of the dispatches it committed: one per prepared copy of each message it repairs,
 *   for at most a page of messages (a paged request's follow-up hint is not named), and a send names nothing.
 * So an ordinary claim waits behind the rows of at most one place: one hint row and every send row its run committed,
 * or, after a selected hint, every send row that hint's run committed; besides the control turns that already run
 * before it (D947). Three kinds of claim are not ordinary. An expedited claim opens no place. A selection's dequeued
 * rows that admit as one group all begin with the selection, before any hint of the batch is named, so none waits
 * behind one; once no ordinary claim of the batch is left to begin, a hint is named at once, at most
 * `maxHintsPastOrdinaryClaims` of them in the batch. A claim whose lease the loop found lost never begins, so a hint
 * held for it waits for the batch's end.
 *
 * Each row is named for one run: one that answers `retry` waits for the batch's release, as any claim does. A batch's
 * selection drops the hints still held back (each was committed, so the batch its commit owes selects it in its own
 * place) and opens its first place. A hint named after the loop started a batch but before its selection ran is
 * claimed by that batch ahead of its first claim, so that claim can wait behind two hints: the selection is the first
 * moment this sees.
 */
export class ALOutboundRepairExpedite {
    private readonly input: ALOutboundRepairExpedite.Input;
    private readonly heldHintEffectIds: string[] = [];
    private placeTaken = false;
    private ordinaryClaimsLeft = 0;
    private hintsNamedPastOrdinaryClaims = 0;

    constructor(input: ALOutboundRepairExpedite.Input) {
        this.input = input;
    }

    /** After a peer control's admission settled: the hint row its commit wrote; undefined when it wrote none. */
    expediteHint(effectId: string | undefined): void {
        if (effectId === undefined) {
            return;
        }
        if (this.ordinaryClaimsLeft === 0) {
            this.expediteUnheldHint(effectId);
        }
        else if (!this.placeTaken) {
            this.placeTaken = true;
            this.input.expedite([effectId]);
        }
        else if (this.heldHintEffectIds.length < this.input.maxHeldHints) {
            this.heldHintEffectIds.push(effectId);
        }
    }

    /** After a gap or repair hint's run committed its repair dispatches: their send rows. */
    expediteSends(effectIds: readonly string[]): void {
        if (effectIds.length > 0) {
            this.input.expedite(effectIds);
        }
    }

    /** As a claim that runs alone begins: an ordinary one opens a place, which its own sends or a held hint take. */
    releaseHeldHint<TPrepared>(claim: ALOutboundRepairExpedite.BegunClaim<TPrepared>): void {
        if (claim.expedited) {
            return;
        }
        this.ordinaryClaimsLeft = Math.max(0, this.ordinaryClaimsLeft - 1);
        const namesSends = claim.payload?.kind === 'repair-hint' && claim.payload.request.trigger !== 'ack-timeout';
        const next = namesSends ? undefined : this.heldHintEffectIds.shift();
        this.placeTaken = namesSends || next !== undefined;
        if (next !== undefined) {
            this.input.expedite([next]);
        }
        if (this.ordinaryClaimsLeft === 0) {
            this.heldHintEffectIds.splice(0).forEach((effectId) => this.expediteUnheldHint(effectId));
        }
    }

    /** As a batch selects its claims, `ordinaryClaimCount` of them run alone: what was held belongs to it now. */
    setSelection(ordinaryClaimCount: number): void {
        this.heldHintEffectIds.length = 0;
        this.placeTaken = false;
        this.ordinaryClaimsLeft = ordinaryClaimCount;
        this.hintsNamedPastOrdinaryClaims = 0;
    }

    private expediteUnheldHint(effectId: string): void {
        if (this.hintsNamedPastOrdinaryClaims < this.input.maxHintsPastOrdinaryClaims) {
            this.hintsNamedPastOrdinaryClaims += 1;
            this.input.expedite([effectId]);
        }
    }
}
