import { describe, expect, it } from 'vitest';

import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { createRoomProcess, type RoomProcess } from './rtc-signal-room-fixture.ts';
import { createRtcSignalingMessage, createRtcSignalingRoom, RTC_SIGNALING_ROOM } from './rtc-signaling-fixture.ts';

const OTHER_SHARED_ROOM: GroupRef = { ...RTC_SIGNALING_ROOM, groupId: 'other-shared-room' };
/** When a page sends the copies of an unanswered offer (D1504), counted from the offer. */
const COPIES_AT_MS = [3_000, 9_000, 21_000, 45_000] as const;

/** Hands the process the offer or a copy of it, which the page sends as a message of its own. */
async function sendOffer(
    process: RoomProcess,
    options: { readonly isRepeated: boolean; readonly room?: GroupRef; }
): Promise<string> {
    const message = createRtcSignalingMessage('offer-1', options);
    await process.hand(message);
    return toALWireText(message);
}

describe('the RTC signal delivery and an offer that is sent again', () => {
    it('delivers the copy that names another shared room, once the first room no longer has both members', async () => {
        const process = await createRoomProcess([
            createRtcSignalingRoom(['sender']),
            createRtcSignalingRoom(undefined, OTHER_SHARED_ROOM)
        ]);

        await sendOffer(process, { isRepeated: false });
        expect(process.receiver.sent).toEqual([]);
        const copy = await sendOffer(process, { isRepeated: true, room: OTHER_SHARED_ROOM });

        expect([process.receiver.sent, process.linked]).toEqual([[copy], []]);
        expect(process.reads).toEqual(['workspace/signal-room', 'workspace/other-shared-room']);
    });

    it('delivers the copy of an offer it refused, once the recipient has joined the room', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom(['sender'])]);

        await sendOffer(process, { isRepeated: false });
        expect(process.receiver.sent).toEqual([]);
        process.write(createRtcSignalingRoom());
        const copy = await sendOffer(process, { isRepeated: true });

        expect(process.receiver.sent).toEqual([copy]);
    });

    it('delivers no copy of an offer it delivered, once a member has left the room', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom()]);

        const offer = await sendOffer(process, { isRepeated: false });
        process.write(createRtcSignalingRoom(['receiver']));
        await process.timers.advanceTo(COPIES_AT_MS[0]);
        await sendOffer(process, { isRepeated: true });

        expect(process.timing.map(({ operation, status }) => ({ operation, status }))).toEqual([
            { operation: 'local-send', status: 'ok' },
            { operation: 'undelivered', status: 'ok' }
        ]);
        expect([process.receiver.sent, process.linked]).toEqual([[offer], []]);
    });

    it('reads the room once for the offer and once for each copy: no read is remembered from one to the next', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom()]);

        const sent = [await sendOffer(process, { isRepeated: false })];
        for (const copyAtMs of COPIES_AT_MS) {
            await process.timers.advanceTo(copyAtMs);
            sent.push(await sendOffer(process, { isRepeated: true }));
        }

        expect(process.receiver.sent).toEqual(sent);
        expect(process.reads).toHaveLength(5);
    });
});
