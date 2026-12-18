import { describe, expect, it } from 'vitest';

import {
    AL_SESSION_DELIVERY_LEASE_MARGIN_MS,
    startALSessionDeliveryLease
} from '@shared/alm/inbound/session-conversation/start-al-session-delivery-lease.ts';

import { createManualTimers } from '../../../resilience/manual-timers.ts';

const SLOT_ENDS_AT_MS = 5_000;
const LEASE = { trackKey: 'track', seq: 2, effectId: 'effect-2', untilMs: 13_000 };

describe('a session claim\'s lease run', () => {
    // In the browser the runtime's clock throws once its server-clock connection ends; read after a lost write, it
    // must not fail the handing of a copy the app returned.
    it('settles the handing as it settled when the clock throws after the lease\'s write is lost', async () => {
        const timers = createManualTimers(0);
        const clock = { reads: 0 };
        const writes = { made: 0 };
        const run = await startALSessionDeliveryLease({
            // Lost three times, one write's attempts; then `gone`, so a run that kept writing ends.
            admissionStore: {
                commitDeliveryLease: async () => {
                    writes.made += 1;
                    return writes.made <= 3 ? 'conflict' : 'gone';
                }
            },
            timers,
            lease: LEASE,
            slotEndsAtMs: SLOT_ENDS_AT_MS,
            clock: {
                nowMs: () => {
                    clock.reads += 1;
                    if (clock.reads > 1) {
                        throw new Error('The server clock connection ended');
                    }
                    return 0;
                }
            }
        });
        expect(run).not.toBe('retry');
        const handing = Promise.withResolvers<string>();
        const stopped = run === 'retry' ? undefined : run.stopAfter(handing.promise);

        await timers.advanceTo(SLOT_ENDS_AT_MS - AL_SESSION_DELIVERY_LEASE_MARGIN_MS);
        handing.resolve('returned');

        expect([clock.reads, writes.made]).toEqual([2, 3]);
        await expect(stopped).resolves.toBe('returned');
    });
});
