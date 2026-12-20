import { describe, expect, it } from 'vitest';

import { ALOutboundRepairExpedite } from '@shared/alm/outbound/repair-expedite/al-outbound-repair-expedite.ts';

/** The expedite and every row list it named to the batch, in order. */
function createExpedite(maxWaitingHints = 4): { expedite: ALOutboundRepairExpedite; named: string[][]; } {
    const named: string[][] = [];
    const expedite = new ALOutboundRepairExpedite({
        expedite: (effectIds) => named.push([...effectIds]),
        maxWaitingHints
    });
    return { expedite, named };
}

describe('the repair expedite (D1125)', () => {
    it('names one hint per ordinary claim, holding the rest in arrival order', () => {
        const { expedite, named } = createExpedite();
        expedite.dropHeldHints(3);

        ['h1', 'h2', 'h3'].forEach((hint) => expedite.expediteHint(hint));
        expect(named).toEqual([['h1']]);
        expedite.releaseHeldHint(false);
        expect(named).toEqual([['h1'], ['h2']]);
        expedite.releaseHeldHint(false);
        expect(named).toEqual([['h1'], ['h2'], ['h3']]);
    });

    it('holds at most `maxWaitingHints`: one past them waits for the batch its commit owes', () => {
        const { expedite, named } = createExpedite(2);
        expedite.dropHeldHints(5);

        ['h1', 'h2', 'h3', 'h4'].forEach((hint) => expedite.expediteHint(hint));
        expedite.releaseHeldHint(false);
        expedite.releaseHeldHint(false);
        expedite.releaseHeldHint(false);

        expect(named).toEqual([['h1'], ['h2'], ['h3']]);
    });

    it('drops what it holds as a batch selects, and opens the selection to its first hint', () => {
        const { expedite, named } = createExpedite();
        expedite.dropHeldHints(3);
        expedite.expediteHint('h1');
        expedite.expediteHint('held');

        expedite.dropHeldHints(3);
        expedite.releaseHeldHint(false);
        expect(named).toEqual([['h1']]);
        expedite.expediteHint('h2');
        expect(named).toEqual([['h1'], ['h2']]);
    });

    it('lets no held hint go as an expedited claim begins: only a claim the batch selected opens the next place', () => {
        const { expedite, named } = createExpedite();
        expedite.dropHeldHints(2);
        expedite.expediteHint('h1');
        expedite.expediteHint('h2');

        expedite.releaseHeldHint(true);
        expect(named).toEqual([['h1']]);
        expedite.releaseHeldHint(false);
        expect(named).toEqual([['h1'], ['h2']]);
    });

    it('names a hint at once when no ordinary claim of the batch is left to begin, at most `maxWaitingHints` of them', () => {
        const { expedite, named } = createExpedite(2);
        expedite.dropHeldHints(1);
        expedite.expediteHint('h1');
        expedite.expediteHint('h2');
        expedite.expediteHint('h3');

        // The batch's last ordinary claim begins: nothing is left to wait behind the hints held for it.
        expedite.releaseHeldHint(false);
        expect(named).toEqual([['h1'], ['h2'], ['h3']]);
        // h3 and h4 are the batch's two named past its ordinary claims; h5 waits for the batch its commit owes.
        expedite.expediteHint('h4');
        expedite.expediteHint('h5');
        expect(named).toEqual([['h1'], ['h2'], ['h3'], ['h4']]);
    });

    it('names at once in a selection of dequeued rows alone, which began with it', () => {
        const { expedite, named } = createExpedite();
        expedite.dropHeldHints(0);

        expedite.expediteHint('h1');
        expedite.expediteHint('h2');

        expect(named).toEqual([['h1'], ['h2']]);
    });

    it('forwards a hint named while no batch runs, which the loop ignores; the next selection reopens its place', () => {
        const { expedite, named } = createExpedite();
        expedite.dropHeldHints(2);
        expedite.releaseHeldHint(false);
        expedite.releaseHeldHint(false);
        // The batch ended: nothing is left of its selection, and the loop names nothing until the next one runs.
        expedite.expediteHint('between-batches');

        expedite.dropHeldHints(2);
        expedite.expediteHint('h1');

        expect(named).toEqual([['between-batches'], ['h1']]);
    });

    it('lets a batch\'s first ordinary claim wait behind two hints when one is named between the batch\'s start and its selection', () => {
        const { expedite, named } = createExpedite();
        expedite.dropHeldHints(2);
        expedite.releaseHeldHint(false);
        // Named after the previous ordinary claim began; the loop's next batch has started, its selection not yet run.
        expedite.expediteHint('before-selection');

        expedite.dropHeldHints(2);
        expedite.expediteHint('after-selection');

        // Both run before the selection's first claim: the documented one-hint slack of a batch's start.
        expect(named).toEqual([['before-selection'], ['after-selection']]);
    });

    it('names a request\'s hint once in a batch, though both its controls commit and name it', () => {
        const { expedite, named } = createExpedite();
        expedite.dropHeldHints(2);
        expedite.expediteHint('h1');
        expedite.expediteHint('h1');
        expedite.expediteHint('h2');

        expedite.releaseHeldHint(false);
        expect(named).toEqual([['h1'], ['h2']]);
    });

    it('names a hint\'s sends at once, and nothing for a run that committed none', () => {
        const { expedite, named } = createExpedite();

        expedite.expediteSends([]);
        expedite.expediteSends(['s1', 's2']);

        expect(named).toEqual([['s1', 's2']]);
    });
});
