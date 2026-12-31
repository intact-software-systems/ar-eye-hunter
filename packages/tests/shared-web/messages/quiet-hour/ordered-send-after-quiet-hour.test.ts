import { describe, expect, it, vi } from 'vitest';

import type { ALAckMode } from '@shared/al-contracts/al-contract.ts';

import { useFakeClock } from '../../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createOrderedRoom, type OrderedRoomStrategy } from './ordered-room-fixture.ts';

const HOUR_MS = 60 * 60_000;
/** The clock step of the quiet spell, in which neither transport has anything to carry. */
const QUIET_STEP_MS = 5_000;

/**
 * The sender starts its track again at 1 after the hour. A page that still held its position would refuse the send as
 * old; one that forgot the track while the sender still counted on would wait for a gap, the risk a minute past the hour.
 */
const CASES: readonly Readonly<{ strategy: OrderedRoomStrategy; ack: ALAckMode; pastHourMs: number; }>[] = [
    { strategy: 'rtc', ack: 'all-logical-recipients', pastHourMs: 5_000 },
    { strategy: 'ws', ack: 'none', pastHourMs: 5_000 },
    { strategy: 'ws', ack: 'none', pastHourMs: 60_000 }
];

describe('an ordered room send after an hour without one', () => {
    useFakeClock();

    it.each(CASES)('reaches every player at once over $strategy with ack $ack, $pastHourMs ms past the hour', async ({ strategy, ack, pastHourMs }) => {
        const room = await createOrderedRoom(strategy);
        for (const name of ['first', 'second']) {
            room.send(name, ack);
            await room.play(1_000);
        }
        const lastSentAtMs = Date.now() - 1_000;
        // The players look once more at the last command when its 30 s lifetime ended.
        await room.play(45_000);
        await advanceQuietlyTo(lastSentAtMs + HOUR_MS + pastHourMs);

        const handle = room.send('after-the-hour', ack);
        await room.play(1_000);

        expect({ heard: room.heard, sender: handle.lifecycle().state }).toEqual({
            heard: { b: ['first', 'second', 'after-the-hour'], c: ['first', 'second', 'after-the-hour'] },
            sender: ack === 'none' ? 'transport-accepted' : 'acknowledged'
        });
    });
});

async function advanceQuietlyTo(atMs: number): Promise<void> {
    while (Date.now() < atMs) {
        await vi.advanceTimersByTimeAsync(Math.min(QUIET_STEP_MS, atMs - Date.now()));
    }
}
