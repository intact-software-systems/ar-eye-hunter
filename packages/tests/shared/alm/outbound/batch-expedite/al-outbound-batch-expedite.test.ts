import { describe, expect, it } from 'vitest';

import { ALOutboundBatchExpedite } from '@shared/alm/outbound/batch-expedite/al-outbound-batch-expedite.ts';

interface NamedRow {
    readonly effectId: string;
    readonly maxRuns: number;
}

/** The count and every row it named to the batch, in order. */
function createExpedite(maxHeldRows = 4): { expedite: ALOutboundBatchExpedite; named: NamedRow[]; } {
    const named: NamedRow[] = [];
    const expedite = new ALOutboundBatchExpedite({
        expedite: (effectId, maxRuns) => named.push({ effectId, maxRuns }),
        maxHeldRows
    });
    return { expedite, named };
}

/** The effect ids of the rows named, in order. */
function toNamedIds(named: readonly NamedRow[]): readonly string[] {
    return named.map((row) => row.effectId);
}

/** A selection that claimed none of the rows held. */
const NONE_SELECTED = (): boolean => false;

/** A claim the batch selected, which runs alone. */
const ORDINARY: ALOutboundBatchExpedite.StartedClaim = { expedited: false };
/** A claim `expedite()` claimed. */
const EXPEDITED: ALOutboundBatchExpedite.StartedClaim = { expedited: true };

describe('the batch expedite', () => {
    it('opens one place as a selection runs and one as each ordinary claim but the last begins, holding the rest in order', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(3, NONE_SELECTED);

        ['r1', 'r2', 'r3', 'r4'].forEach((row) => expedite.expediteRow(row, 1));
        expect(toNamedIds(named)).toEqual(['r1']);
        expedite.startClaim(ORDINARY);
        expect(toNamedIds(named)).toEqual(['r1', 'r2']);
        expedite.startClaim(ORDINARY);
        expect(toNamedIds(named)).toEqual(['r1', 'r2', 'r3']);
        // The last ordinary claim opens no place: no claim of the batch is left to run behind it.
        expedite.startClaim(ORDINARY);
        expect(toNamedIds(named)).toEqual(['r1', 'r2', 'r3']);
    });

    it('holds a row named once the batch\'s last ordinary claim began until the next selection', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(1, NONE_SELECTED);
        expedite.startClaim(ORDINARY);

        expedite.expediteRow('late', 1);
        expect(named).toEqual([]);

        expedite.setSelection(2, NONE_SELECTED);
        expect(toNamedIds(named)).toEqual(['late']);
    });

    it('names held rows oldest first and each once, a place at a time', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(1, NONE_SELECTED);
        expedite.startClaim(ORDINARY);
        expedite.expediteRow('first', 1);
        expedite.expediteRow('second', 1);
        expedite.expediteRow('first', 1);

        expedite.setSelection(3, NONE_SELECTED);
        expect(toNamedIds(named)).toEqual(['first']);
        expedite.startClaim(ORDINARY);
        expect(toNamedIds(named)).toEqual(['first', 'second']);
        expedite.startClaim(ORDINARY);
        expect(toNamedIds(named)).toEqual(['first', 'second']);
    });

    it('drops a held row the selection claimed: it runs as the selection\'s own claim, and the next held row takes the place', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(1, NONE_SELECTED);
        expedite.startClaim(ORDINARY);
        expedite.expediteRow('claimed', 1);
        expedite.expediteRow('held', 1);

        expedite.setSelection(2, (effectId) => effectId === 'claimed');
        expedite.startClaim(ORDINARY);
        expedite.setSelection(2, NONE_SELECTED);

        expect(toNamedIds(named)).toEqual(['held']);
    });

    it('holds at most `maxHeldRows`: one past them waits for a batch to select it', () => {
        const { expedite, named } = createExpedite(2);
        expedite.setSelection(1, NONE_SELECTED);
        expedite.startClaim(ORDINARY);
        ['r1', 'r2', 'r3'].forEach((row) => expedite.expediteRow(row, 1));

        expedite.setSelection(4, NONE_SELECTED);
        expedite.startClaim(ORDINARY);
        expedite.startClaim(ORDINARY);

        expect(toNamedIds(named)).toEqual(['r1', 'r2']);
    });

    it('opens no place as an expedited claim begins: only a claim the batch selected opens the next one', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2, NONE_SELECTED);
        expedite.expediteRow('r1', 1);
        expedite.expediteRow('r2', 1);

        expedite.startClaim(EXPEDITED);
        expect(toNamedIds(named)).toEqual(['r1']);
        expedite.startClaim(ORDINARY);
        expect(toNamedIds(named)).toEqual(['r1', 'r2']);
    });

    it('names each row for the runs its caller gave it, held or not', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(1, NONE_SELECTED);
        expedite.expediteRow('now', 3);
        expedite.expediteRow('held', 2);

        expedite.startClaim(ORDINARY);
        expedite.setSelection(1, NONE_SELECTED);

        expect(named).toEqual([{ effectId: 'now', maxRuns: 3 }, { effectId: 'held', maxRuns: 2 }]);
    });

    it('spends no place on a row already named since the selection: the next row named takes it', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(3, NONE_SELECTED);
        expedite.expediteRow('r1', 1);
        expedite.startClaim(ORDINARY);

        expedite.expediteRow('r1', 1);
        expedite.expediteRow('r2', 1);

        expect(toNamedIds(named)).toEqual(['r1', 'r2']);
    });

    it('holds no repeat of the row holding the place: the next place goes to the row named after it', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(3, NONE_SELECTED);
        expedite.expediteRow('r1', 1);
        expedite.expediteRow('r1', 1);
        expedite.expediteRow('r2', 1);

        expedite.startClaim(ORDINARY);

        expect(toNamedIds(named)).toEqual(['r1', 'r2']);
    });

    it('spends no place on a row the selection claimed: it runs as the selection\'s own claim', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2, (effectId) => effectId === 'selected');

        expedite.expediteRow('selected', 1);
        expedite.expediteRow('r1', 1);

        expect(toNamedIds(named)).toEqual(['r1']);
    });

    it('names a row again once a later selection opens: a row named in an earlier batch is not this one\'s', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(1, NONE_SELECTED);
        expedite.expediteRow('r1', 1);
        expedite.startClaim(ORDINARY);

        expedite.setSelection(1, NONE_SELECTED);
        expedite.expediteRow('r1', 1);

        expect(toNamedIds(named)).toEqual(['r1', 'r1']);
    });

    it('names one row, not more, while a batch whose last ordinary claim never began keeps its stretch open', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2, NONE_SELECTED);
        expedite.startClaim(ORDINARY);
        // The last ordinary claim lost its lease before it began, so no claim closes the stretch.

        ['slack', 'r2', 'r3'].forEach((row) => expedite.expediteRow(row, 1));
        expect(toNamedIds(named)).toEqual(['slack']);

        expedite.setSelection(1, NONE_SELECTED);
        expect(toNamedIds(named)).toEqual(['slack', 'r2']);
    });

    it('opens one place to a selection of no ordinary claim, which stays open until the next selection', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(0, NONE_SELECTED);

        expedite.expediteRow('r1', 1);
        expedite.expediteRow('r2', 1);
        expect(toNamedIds(named)).toEqual(['r1']);

        expedite.setSelection(0, NONE_SELECTED);
        expect(toNamedIds(named)).toEqual(['r1', 'r2']);
    });
});
