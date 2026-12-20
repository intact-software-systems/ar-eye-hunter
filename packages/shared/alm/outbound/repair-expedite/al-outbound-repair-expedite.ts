import type { ALOutboundDurableEffect } from '../admission/al-outbound-admission-store.ts';

export namespace ALOutboundRepairExpedite {
    export interface Input {
        /** Names work rows of this lane to its running batch, `maxRuns` runs each; does nothing while no batch runs. */
        readonly expedite: (effectIds: readonly string[], maxRuns: number) => void;
        /** The most rows held back for a later place, in this batch or the next. */
        readonly maxHeldRows: number;
    }

    /** A claim that runs alone, as it begins. */
    export interface BegunClaim<TPrepared> {
        /** Whether `expedite()` claimed it: an expedited claim opens no place. */
        readonly expedited: boolean;
        /** The work it runs; undefined when none could be read. A gap or repair request's hint fills its own place. */
        readonly payload: ALOutboundDurableEffect<TPrepared> | undefined;
    }
}

/** A row waiting for a place: its effect id and the runs the batch that claims it gives it. */
interface HeldRow {
    readonly effectId: string;
    readonly maxRuns: number;
}

/**
 * Moves rows of the lane's own to the front of its running batch (D1125), and is the one bound on how many: the hint
 * row a committed gap NACK or `al.control.repair.v3` wrote, the send rows a gap or repair request's hint's run
 * committed, and any other row a caller names through `expediteRow`, such as a pending control's replays. Nothing
 * else is named: an ack-timeout hint and a relay forward's re-send wait for their place as any committed row does. A
 * hint row is named only by the commit that wrote it, so a request's second control names nothing.
 *
 * Every named row takes a place, and only the batch's selection opens places, so what this names is bounded and ends
 * with the batch. The bound is in rows, not messages:
 * - A selection opens one place, and each ordinary claim, one the batch selected that runs alone, one more as it
 *   begins, except the last. Its run fills that place when it is a gap or repair request's hint, whose sends this
 *   names; otherwise the place takes the row held back longest, or the first row named once it began. Every other row
 *   is held back.
 * - A hint's run names the send rows of the dispatches it committed: one per prepared copy of each message it repairs,
 *   for at most a page of messages (a paged request's follow-up hint is not named). A send row's run names no row; a
 *   pending control's replay names the hint row its commit wrote, through `expediteHint`, in a place of its own.
 * - Once the batch's last ordinary claim began, no place opens until the next selection, and a row named meanwhile is
 *   held (provisional, awaiting ruling). Named then, it would hold open a batch none of whose own claims waits behind
 *   it, while the rows committed meanwhile and its due retries wait for its end (hosted run 50599100565 kept one open
 *   16 s that way). When that last claim is a hint, its run names none of its sends: they are committed rows the next
 *   selection claims. A hint `expedite()` claimed already holds a place, so it names its own sends.
 * - The rows held back, each once, go to the next selection's places, oldest first; a held row that selection already
 *   claimed is dropped, as it runs as the selection's own claim.
 * So an ordinary claim waits behind the rows of at most one place: one named row and every send row a hint's run
 * committed, besides the control turns that already run before it (D947). A selection's dequeued rows that admit as
 * one group all begin with it, before any named row is claimed, so none waits behind one.
 *
 * The stretch in which places open, from a selection on, closes only as a begun claim leaves no ordinary claim of its
 * selection to begin: this sees no batch's end. After a selection of no ordinary claim (an empty or dequeue-only one), or one whose last claim the loop skipped
 * before it began because its lease was lost, the stretch stays open until the next selection, and one row named then
 * takes its one place. Between batches the loop ignores that name, and the row, committed work, is selected later as
 * any row is; while a batch whose last lease was lost still runs, that one row can run after its last begun claim; and
 * named after the loop started the next batch but before its selection ran, it is claimed ahead of that batch's first
 * claim, which can then wait behind two places. The slack is that one place, at most one row.
 *
 * Each row is named for its runs: one that answers `retry` past them waits for the batch's release, as any claim
 * does.
 */
export class ALOutboundRepairExpedite {
    private readonly input: ALOutboundRepairExpedite.Input;
    private heldRows: HeldRow[] = [];
    private placeTaken = false;
    private ordinaryClaimsLeft = 0;
    /** From a selection until its last ordinary claim began: the stretch in which places open. */
    private selectionOpen = false;
    /** Whether the claim that began last is a gap or repair request's hint that holds a place for its sends. */
    private hintHoldsPlace = false;

    constructor(input: ALOutboundRepairExpedite.Input) {
        this.input = input;
    }

    /** After a peer control's admission settled: the hint row its commit wrote; undefined when it wrote none. */
    expediteHint(effectId: string | undefined): void {
        if (effectId !== undefined) {
            this.expediteRow(effectId, 1);
        }
    }

    /** A row of the lane's own to run ahead of the batch's remaining claims, `maxRuns` runs, once a place opens. */
    expediteRow(effectId: string, maxRuns: number): void {
        const row = { effectId, maxRuns };
        if (this.selectionOpen && !this.placeTaken) {
            this.placeTaken = true;
            this.nameRow(row);
        }
        else if (
            this.heldRows.length < this.input.maxHeldRows && !this.heldRows.some((held) => held.effectId === effectId)
        ) {
            this.heldRows.push(row);
        }
    }

    /** After a gap or repair hint's run committed its repair dispatches: their send rows, in that hint's place. */
    expediteSends(effectIds: readonly string[]): void {
        if (this.hintHoldsPlace && effectIds.length > 0) {
            this.input.expedite(effectIds, 1);
        }
    }

    /** As a claim that runs alone begins: an ordinary one opens a place, which its own sends or a held row take. */
    beginClaim<TPrepared>(claim: ALOutboundRepairExpedite.BegunClaim<TPrepared>): void {
        const namesSends = claim.payload?.kind === 'repair-hint' && claim.payload.request.trigger !== 'ack-timeout';
        if (claim.expedited) {
            this.hintHoldsPlace = namesSends;
            return;
        }
        this.ordinaryClaimsLeft = Math.max(0, this.ordinaryClaimsLeft - 1);
        // The last one opens no place: no claim of the batch is left to run behind it (provisional, D1125).
        this.selectionOpen = this.ordinaryClaimsLeft > 0;
        // Its sends, unnamed, are committed rows the next selection claims.
        this.hintHoldsPlace = namesSends && this.selectionOpen;
        const next = namesSends || !this.selectionOpen ? undefined : this.heldRows.shift();
        this.placeTaken = this.hintHoldsPlace || next !== undefined;
        if (next !== undefined) {
            this.nameRow(next);
        }
    }

    /**
     * As a batch selects its claims, `ordinaryClaimCount` of them run alone: its first place takes a held row. A held
     * row the selection claimed runs as its claim, so it is dropped and takes no place.
     */
    setSelection(ordinaryClaimCount: number, isSelected: (effectId: string) => boolean): void {
        this.ordinaryClaimsLeft = ordinaryClaimCount;
        this.placeTaken = false;
        this.selectionOpen = true;
        this.hintHoldsPlace = false;
        const [next, ...rest] = this.heldRows.filter((row) => !isSelected(row.effectId));
        this.heldRows = rest;
        if (next !== undefined) {
            this.placeTaken = true;
            this.nameRow(next);
        }
    }

    private nameRow(row: HeldRow): void {
        this.input.expedite([row.effectId], row.maxRuns);
    }
}
