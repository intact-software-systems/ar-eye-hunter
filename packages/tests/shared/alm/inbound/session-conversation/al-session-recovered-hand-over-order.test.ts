import { describe, expect, it, onTestFinished } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import '../../../../setup-browser-indexeddb.ts';
import { readLeaseEndMs, runTabsUntil } from './holding-pages.ts';
import { admit, createNoticePage, runUntil, setPageTime, useNoticePageClock } from './notice-pages.ts';

useNoticePageClock();

/**
 * The tab's listeners as the `rallar.messages` gate runs them: each message notified once; a hand-over of a message whose
 * listeners still run either waits for them (`wait`) or ends at once (`at-once`).
 */
function createTabListeners(secondHandOver: 'wait' | 'at-once') {
    const heard: string[] = [];
    const running = new Map<number, Promise<void>>();
    const held = Promise.withResolvers<void>();
    return {
        heard,
        endHeld: () => held.resolve(),
        receive: async (msg: ALMessage) => {
            const seq = msg.ordering!.seq!;
            const run = running.get(seq);
            if (run !== undefined) {
                if (secondHandOver === 'wait') {
                    await run;
                }
                return;
            }
            const started = (async () => {
                heard.push(`${seq}`);
                if (seq === 2) {
                    await held.promise;
                    heard.push('handled 2');
                }
            })();
            running.set(seq, started);
            await started;
        }
    };
}

// The tab hands 2 at 0 s and its listener runs past the claim's lease; the tab, connected again, claims 2 after it.
async function runRecoveredHandOver(secondHandOver: 'wait' | 'at-once'): Promise<readonly string[]> {
    const listeners = createTabListeners(secondHandOver);
    onTestFinished(listeners.endHeld);
    const first = createNoticePage(`recovered-hand-over-${secondHandOver}`, 'memory', { receive: listeners.receive });
    await admit(first.page, { seq: 1, priorSeq: 0 });
    await runUntil(first.page, 0);
    await admit(first.page, { seq: 2, priorSeq: 1 });
    await admit(first.page, { seq: 3, priorSeq: 2 });
    await runUntil(first.page, 0);
    const leaseEndMs = await readLeaseEndMs(first.page);
    const again = createNoticePage(`recovered-hand-over-${secondHandOver}-again`, 'memory', {
        connectionOf: first,
        receive: listeners.receive
    });
    setPageTime(again.page, leaseEndMs);
    await runTabsUntil([again.page], leaseEndMs + 2_000);
    listeners.endHeld();
    await runTabsUntil([again.page], leaseEndMs + 4_000);
    return listeners.heard;
}

describe('a tab whose recovered claim hands again a message its listeners still run', () => {
    it('hands the message after it only once those listeners return, as the second hand-over waits for them', async () => {
        expect(await runRecoveredHandOver('wait')).toEqual(['1', '2', 'handled 2', '3']);
    });

    it('would hand the message after it while those listeners still run, were the second hand-over to end at once', async () => {
        expect(await runRecoveredHandOver('at-once')).toEqual(['1', '2', '3', 'handled 2']);
    });
});
