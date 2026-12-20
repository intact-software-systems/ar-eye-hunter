export namespace ALOutboundBatchExpedite {
    export interface Input {
        /** Names a work row of this lane to its running batch, `maxRuns` runs; does nothing while no batch runs. */
        readonly expedite: (effectId: string, maxRuns: number) => void;
        /** The most rows held back for a later place, in this batch or the next. */
        readonly maxHeldRows: number;
    }

    /** A claim that runs alone, as it begins. */
    export interface StartedClaim {
        /** Whether `expedite()` claimed it: an expedited claim opens no place. */
        readonly expedited: boolean;
    }
}

/** A row named to the batch, or held for a place: its effect id and the runs the batch that claims it gives it. */
interface NamedRow {
    readonly effectId: string;
    readonly maxRuns: number;
}

/**
 * The one bound on how many rows of the lane's own run ahead of its running batch's remaining claims: a pending
 * control's replays, and any other row a caller names through `expediteRow`. Every named row takes a place, and only
 * the batch's selection opens places, so what this names is bounded and ends with the batch. The bound is in rows:
 * - A selection opens one place, and each ordinary claim, one the batch selected that runs alone, one more as it
 *   begins, except the last. The place takes the row held back longest, or the first row named once it opened. Every
 *   other row is held back.
 * - Once the batch's last ordinary claim began, no place opens until the next selection, and a row named meanwhile is
 *   held (provisional, awaiting ruling). Named then, it would hold open a batch none of whose own claims waits behind
 *   it, while the rows committed meanwhile and its due retries wait for its end.
 * - The rows held back, each once and at most `maxHeldRows`, go to the next selection's places, oldest first; a held
 *   row that selection already claimed is dropped, as it runs as the selection's own claim.
 * - A row named since the selection, or one the selection claimed, takes no place and is not held when named again,
 *   as a repeat of a parked control is: the batch claims it once, so a place spent on it would claim nothing.
 * So an ordinary claim waits behind at most one named row, besides the control turns that already run before it
 * (D947). A selection's dequeued rows that admit as one group all begin with it, before any named row is claimed, so
 * none waits behind one.
 *
 * The stretch in which places open, from a selection on, closes only as a begun claim leaves no ordinary claim of its
 * selection to begin: this sees no batch's end. After a selection of no ordinary claim (an empty or dequeue-only one),
 * or one whose last claim the loop skipped before it began because its lease was lost, the stretch stays open until the
 * next selection, and one row named then takes its one place. Between batches the loop ignores that name, and the row,
 * committed work, is selected later as any row is; while a batch whose last lease was lost still runs, that one row can
 * run after its last begun claim; and named after the loop started the next batch but before its selection ran, it is
 * claimed ahead of that batch's first claim, which can then wait behind two places. The slack is that one place, at
 * most one row.
 *
 * Each row is named for its runs: one that answers `retry` past them waits for the batch's release, as any claim does.
 */
export class ALOutboundBatchExpedite {
    private readonly input: ALOutboundBatchExpedite.Input;
    private heldRows: NamedRow[] = [];
    /** The rows named since the selection: a repeat of one spends no place, as `expedite()` claims it once. */
    private readonly namedRowIds = new Set<string>();
    /** Whether the batch's selection claimed a row: such a row runs as its claim, and spends no place. */
    private isSelected: (effectId: string) => boolean = () => false;
    private placeTaken = false;
    private ordinaryClaimsLeft = 0;
    /** From a selection until its last ordinary claim began: the stretch in which places open. */
    private selectionOpen = false;

    constructor(input: ALOutboundBatchExpedite.Input) {
        this.input = input;
    }

    /** A row of the lane's own to run ahead of the batch's remaining claims, `maxRuns` runs, once a place opens. */
    expediteRow(effectId: string, maxRuns: number): void {
        const row = { effectId, maxRuns };
        if (this.namedRowIds.has(effectId) || this.isSelected(effectId)) {
            return;
        }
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

    /** As a claim that runs alone begins: an ordinary one but the batch's last opens a place, which a held row takes. */
    startClaim(claim: ALOutboundBatchExpedite.StartedClaim): void {
        if (claim.expedited) {
            return;
        }
        this.ordinaryClaimsLeft = Math.max(0, this.ordinaryClaimsLeft - 1);
        // The last one opens no place: no claim of the batch is left to run behind it (provisional).
        this.selectionOpen = this.ordinaryClaimsLeft > 0;
        const next = this.selectionOpen ? this.heldRows.shift() : undefined;
        this.placeTaken = next !== undefined;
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
        this.isSelected = isSelected;
        this.namedRowIds.clear();
        this.placeTaken = false;
        this.selectionOpen = true;
        const [next, ...rest] = this.heldRows.filter((row) => !isSelected(row.effectId));
        this.heldRows = rest;
        if (next !== undefined) {
            this.placeTaken = true;
            this.nameRow(next);
        }
    }

    /** Names the row to the batch and remembers it, so a repeat of it takes no place. */
    private nameRow(row: NamedRow): void {
        this.namedRowIds.add(row.effectId);
        this.input.expedite(row.effectId, row.maxRuns);
    }
}
