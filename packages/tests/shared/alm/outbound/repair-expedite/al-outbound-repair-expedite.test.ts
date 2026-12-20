import { describe, expect, it } from 'vitest';

import { ALOutboundRepairExpedite } from '@shared/alm/outbound/repair-expedite/al-outbound-repair-expedite.ts';

/** The expedite and every row list it named to the batch, in order. */
function createExpedite(maxHints = 4): { expedite: ALOutboundRepairExpedite; named: string[][]; } {
    const named: string[][] = [];
    const expedite = new ALOutboundRepairExpedite({
        expedite: (effectIds) => named.push([...effectIds]),
        maxHeldHints: maxHints,
        maxHintsPastOrdinaryClaims: maxHints
    });
    return { expedite, named };
}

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
        expedite.setSelection(3);

        ['h1', 'h2', 'h3'].forEach((hint) => expedite.expediteHint(hint));
        expect(named).toEqual([['h1']]);
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1'], ['h2']]);
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1'], ['h2'], ['h3']]);
    });

    it('holds at most `maxHeldHints`: one past them waits for the batch its commit owes', () => {
        const { expedite, named } = createExpedite(2);
        expedite.setSelection(5);

        ['h1', 'h2', 'h3', 'h4'].forEach((hint) => expedite.expediteHint(hint));
        expedite.releaseHeldHint(ORDINARY);
        expedite.releaseHeldHint(ORDINARY);
        expedite.releaseHeldHint(ORDINARY);

        expect(named).toEqual([['h1'], ['h2'], ['h3']]);
    });

    it('drops what it holds as a batch selects, and opens the selection to its first hint', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(3);
        expedite.expediteHint('h1');
        expedite.expediteHint('held');

        expedite.setSelection(3);
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1']]);
        expedite.expediteHint('h2');
        expect(named).toEqual([['h1'], ['h2']]);
    });

    it('lets no held hint go as an expedited claim begins: only a claim the batch selected opens the next place', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2);
        expedite.expediteHint('h1');
        expedite.expediteHint('h2');

        expedite.releaseHeldHint(EXPEDITED);
        expect(named).toEqual([['h1']]);
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1'], ['h2']]);
    });

    it('names a hint at once when no ordinary claim of the batch is left to begin, at most `maxHintsPastOrdinaryClaims` of them', () => {
        const { expedite, named } = createExpedite(2);
        expedite.setSelection(1);
        expedite.expediteHint('h1');
        expedite.expediteHint('h2');
        expedite.expediteHint('h3');

        // The batch's last ordinary claim begins: nothing is left to wait behind the hints held for it.
        expedite.releaseHeldHint(ORDINARY);
        expect(named).toEqual([['h1'], ['h2'], ['h3']]);
        // h3 and h4 are the batch's two named past its ordinary claims; h5 waits for the batch its commit owes.
        expedite.expediteHint('h4');
        expedite.expediteHint('h5');
        expect(named).toEqual([['h1'], ['h2'], ['h3'], ['h4']]);
    });

    it('names at once in a selection of dequeued rows alone, which began with it', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(0);

        expedite.expediteHint('h1');
        expedite.expediteHint('h2');

        expect(named).toEqual([['h1'], ['h2']]);
    });

    it('forwards a hint named while no batch runs, which the loop ignores; the next selection reopens its place', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2);
        expedite.releaseHeldHint(ORDINARY);
        expedite.releaseHeldHint(ORDINARY);
        // The batch ended: nothing is left of its selection, and the loop names nothing until the next one runs.
        expedite.expediteHint('between-batches');

        expedite.setSelection(2);
        expedite.expediteHint('h1');

        expect(named).toEqual([['between-batches'], ['h1']]);
    });

    it('lets a batch\'s first ordinary claim wait behind two hints when one is named between the batch\'s start and its selection', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2);
        expedite.releaseHeldHint(ORDINARY);
        // Named after the previous ordinary claim began; the loop's next batch has started, its selection not yet run.
        expedite.expediteHint('before-selection');

        expedite.setSelection(2);
        expedite.expediteHint('after-selection');

        // Both run before the selection's first claim: the documented one-hint slack of a batch's start.
        expect(named).toEqual([['before-selection'], ['after-selection']]);
    });

    it('lets a selected hint\'s own sends take its place: a held hint is named as the next ordinary claim begins', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(3);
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

    it('names nothing for a control whose commit wrote no hint row', () => {
        const { expedite, named } = createExpedite();
        expedite.setSelection(2);

        expedite.expediteHint(undefined);
        expedite.expediteHint('h1');

        expect(named).toEqual([['h1']]);
    });

    it('names a hint\'s sends at once, and nothing for a run that committed none', () => {
        const { expedite, named } = createExpedite();

        expedite.expediteSends([]);
        expedite.expediteSends(['s1', 's2']);

        expect(named).toEqual([['s1', 's2']]);
    });
});
