import { describe, expect, it } from 'vitest';

import { ALOutboundRepairExpedite } from '@shared/alm/outbound/repair-expedite/al-outbound-repair-expedite.ts';

/** The expedite and every row list it named to the batch, in order. */
function createExpedite(maxHeld = 4): { expedite: ALOutboundRepairExpedite; named: string[][]; runs: number[]; } {
    const named: string[][] = [];
    const runs: number[] = [];
    const expedite = new ALOutboundRepairExpedite({
        expedite: (effectIds, maxRuns) => {
            named.push([...effectIds]);
            runs.push(maxRuns);
        },
        maxHeldRows: maxHeld
    });
    return { expedite, named, runs };
}

/** A selection that claimed none of the rows held. */
const NONE_SELECTED = (): boolean => false;

/** An ordinary claim the batch selected that names no sends of its own. */
const ORDINARY: ALOutboundRepairExpedite.BegunClaim<never> = {
    expedited: false,
    payload: { kind: 'ack-timeout', msgId: 'm' }
};
/** A claim `expedite()` claimed. */
const EXPEDITED: ALOutboundRepairExpedite.BegunClaim<never> = { expedited: true, payload: undefined };
/** A gap request's hint the batch selected, whose run names its own sends. */
const SELECTED_HINT: ALOutboundRepairExpedite.BegunClaim<never> = {
    expedited: false,
    payload: {
        kind: 'repair-hint',
        msgId: 'm',
        request: { trigger: 'nack', requestedByPeerId: 'peer-1', failedPeerIds: [], missingRanges: [{ from: 2, to: 2 }], gapRequestNumber: 1 }
    }
};

describe('the repair expedite (D1125)', () => {
    it('names one hint per ordinary claim, holding the rest in arrival order', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(3, NONE_SELECTED);

        ['h1', 'h2', 'h3'].forEach((hint) => expedite.expediteHint(hint));
        expect(named).toEqual([['h1']]);
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1'], ['h2']]);
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1'], ['h2'], ['h3']]);
    });

    it('holds at most `maxHeldRows`: one past them waits for the batch its commit owes', () => {
        const { expedite, named } = createExpedite(2);
        expedite.setSelection(5, NONE_SELECTED);

        ['h1', 'h2', 'h3', 'h4'].forEach((hint) => expedite.expediteHint(hint));
        expedite.releaseHeldHint(ORDINARY);
        expedite.releaseHeldHint(ORDINARY);
        expedite.releaseHeldHint(ORDINARY);

        expect(named).toEqual([['h1'], ['h2'], ['h3']]);
    });

    it('carries what it holds into the next selection, whose first place takes the row held longest', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(3, NONE_SELECTED);
        expedite.expediteHint('h1');
        expedite.expediteHint('held');

        expedite.setSelection(3, NONE_SELECTED);
        expect(named).toEqual([['h1'], ['held']]);
        expedite.releaseHeldHint(ORDINARY);
        expedite.expediteHint('h2');
        expect(named).toEqual([['h1'], ['held'], ['h2']]);
    });

    it('lets no held hint go as an expedited claim begins: only a claim the batch selected opens the next place', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2, NONE_SELECTED);
        expedite.expediteHint('h1');
        expedite.expediteHint('h2');

        expedite.releaseHeldHint(EXPEDITED);
        expect(named).toEqual([['h1']]);
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1'], ['h2']]);
    });

    it('names nothing once the batch\'s last ordinary claim began: what it holds goes to the next batch\'s first places', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(1, NONE_SELECTED);
        expedite.expediteHint('h1');
        expedite.expediteHint('h2');

        // The batch's last ordinary claim begins: a row named now would only hold open a batch nothing of it waits in.
        expedite.releaseHeldHint(ORDINARY);
        expedite.expediteHint('h3');
        expect(named).toEqual([['h1']]);

        // The next batch opens its first place to the row held longest, and each ordinary claim one more.
        expedite.setSelection(2, NONE_SELECTED);
        expect(named).toEqual([['h1'], ['h2']]);
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1'], ['h2'], ['h3']]);
    });

    it('counts every caller\'s row in the same places: a pending control\'s replays wait for a place as a hint does', () => {
        const { expedite, named, runs } = createExpedite();
        expedite.setSelection(1, NONE_SELECTED);
        expedite.expediteHint('h1');
        expedite.expediteRow('control', 3);

        expect(named).toEqual([['h1']]);
        expedite.releaseHeldHint(ORDINARY);
        expedite.setSelection(1, NONE_SELECTED);
        expect(named).toEqual([['h1'], ['control']]);
        expect(runs).toEqual([1, 3]);
    });

    it('carries at most `maxHeldRows` to the next batch: one past them waits for the batch its commit owes', () => {
        const { expedite, named } = createExpedite(1);
        expedite.setSelection(1, NONE_SELECTED);
        expedite.releaseHeldHint(ORDINARY);
        expedite.expediteHint('h1');
        expedite.expediteHint('h2');

        expedite.setSelection(1, NONE_SELECTED);
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1']]);
    });

    it('opens one place to a selection of dequeued rows alone, which began with it', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(0, NONE_SELECTED);

        expedite.expediteHint('h1');
        expedite.expediteHint('h2');
        expect(named).toEqual([['h1']]);

        expedite.setSelection(0, NONE_SELECTED);
        expect(named).toEqual([['h1'], ['h2']]);
    });

    it('holds a hint named between batches for the next selection\'s first place', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2, NONE_SELECTED);
        expedite.releaseHeldHint(ORDINARY);
        expedite.releaseHeldHint(ORDINARY);
        // The batch ended or is ending: nothing is left of its selection to begin.
        expedite.expediteHint('between-batches');
        expect(named).toEqual([]);

        expedite.setSelection(2, NONE_SELECTED);
        expedite.expediteHint('h1');
        expect(named).toEqual([['between-batches']]);
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['between-batches'], ['h1']]);
    });

    it('leaves one place open past a last ordinary claim that never began: a row named then takes it, once', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2, NONE_SELECTED);
        expedite.releaseHeldHint(ORDINARY);
        // The last claim's lease was lost, so it never begins: the stretch stays open until the next selection.
        expedite.expediteHint('after-lost-claim');
        expedite.expediteHint('held');

        expedite.setSelection(2, NONE_SELECTED);
        expedite.expediteHint('after-selection');

        // A batch the loop started before that selection claims both ahead of its first claim: one place of slack.
        expect(named).toEqual([['after-lost-claim'], ['held']]);
    });

    it('names one row before a selection\'s first claim when the previous batch\'s last ordinary claim began', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2, NONE_SELECTED);
        expedite.releaseHeldHint(ORDINARY);
        expedite.releaseHeldHint(ORDINARY);
        expedite.expediteHint('before-selection');

        expedite.setSelection(2, NONE_SELECTED);
        expedite.expediteHint('after-selection');

        expect(named).toEqual([['before-selection']]);
    });

    it('lets a selected hint\'s own sends take its place: a held hint is named as the next ordinary claim begins', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(4, NONE_SELECTED);
        expedite.expediteHint('h1');
        expedite.expediteHint('held');

        expedite.releaseHeldHint(SELECTED_HINT);
        expect(named).toEqual([['h1']]);
        expedite.expediteSends(['s1']);
        expedite.expediteHint('held-behind-it');
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1'], ['s1'], ['held']]);
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1'], ['s1'], ['held'], ['held-behind-it']]);
    });

    it('names no sends for a selected hint that is the batch\'s last ordinary claim: they wait for the next selection', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(1, NONE_SELECTED);

        expedite.releaseHeldHint(SELECTED_HINT);
        expedite.expediteSends(['s1']);

        expect(named).toEqual([]);
    });

    it('names the sends of a hint `expedite()` claimed, which holds its place, even past the last ordinary claim', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(1, NONE_SELECTED);
        expedite.releaseHeldHint(ORDINARY);

        expedite.releaseHeldHint({ ...SELECTED_HINT, expedited: true });
        expedite.expediteSends(['s1']);

        expect(named).toEqual([['s1']]);
    });

    it('names no held row the selection itself claimed: its first place takes the next one held', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(1, NONE_SELECTED);
        expedite.releaseHeldHint(ORDINARY);
        expedite.expediteHint('h1');
        expedite.expediteHint('h2');

        expedite.setSelection(2, (effectId) => effectId === 'h1');

        expect(named).toEqual([['h2']]);
    });

    it('holds a row named twice once', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(1, NONE_SELECTED);
        expedite.releaseHeldHint(ORDINARY);
        expedite.expediteRow('control', 3);
        expedite.expediteRow('control', 3);
        expedite.expediteHint('h2');

        expedite.setSelection(3, NONE_SELECTED);
        expedite.releaseHeldHint(ORDINARY);

        expect(named).toEqual([['control'], ['h2']]);
    });

    it('names nothing for a control whose commit wrote no hint row', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2, NONE_SELECTED);

        expedite.expediteHint(undefined);
        expedite.expediteHint('h1');

        expect(named).toEqual([['h1']]);
    });

    it('names a hint\'s sends at once, and nothing for a run that committed none', () => {
        const { expedite, named } = createExpedite();
        expedite.releaseHeldHint({ ...SELECTED_HINT, expedited: true });

        expedite.expediteSends([]);
        expedite.expediteSends(['s1', 's2']);

        expect(named).toEqual([['s1', 's2']]);
    });
});
