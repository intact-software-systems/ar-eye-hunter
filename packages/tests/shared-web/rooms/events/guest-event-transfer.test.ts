import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { GuestSessionBooking } from '@shared-web/browser/rooms/sessions/guest-session-booking.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';

afterEach(() => vi.unstubAllGlobals());

it('recovers the event transfer after a lost response while a scheduled booking transfers independently in the same browser', async () => {
    const lobby = { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'pickup' };
    const events: { url: string; guestSecret: string; transferCode: string }[] = [];
    const bookingProofs: string[] = [];
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        const { action, guestSecret, transferCode } = JSON.parse(String(options.body));
        if (url.includes('/session/guest/')) {
            bookingProofs.push(guestSecret);
            return Response.json({ accepted: true });
        }
        events.push({ url, guestSecret, transferCode });
        if (events.length === 1) throw new TypeError('Response lost');
        return Response.json(action ? { revision: 2 } : { transferred: false });
    });

    await expect(new GuestEventTransfer(lobby).issue()).rejects.toThrow('Response lost');
    const bookingCode = await new GuestSessionBooking(lobby).issueTransfer(1);
    const recoveredCode = await new GuestEventTransfer(lobby).issue();
    expect(events[1]).toEqual(events[0]);
    expect(recoveredCode).toBe(events[0]?.transferCode);
    expect(bookingCode).not.toBe(recoveredCode);
    expect(bookingProofs[0]).not.toBe(events[0]?.guestSecret);

    const otherRoom = { ...lobby, groupId: 'later' };
    await new GuestSessionBooking(otherRoom).change('reserve', 1);
    await new GuestEventTransfer(otherRoom).transferred();
    expect(bookingProofs[1]).toBe(bookingProofs[0]);
    expect(events[2]?.guestSecret).not.toBe(events[0]?.guestSecret);

    const otherWorkspace = { ...lobby, workspaceId: crypto.randomUUID() };
    await new GuestSessionBooking(otherWorkspace).change('reserve', 1);
    await new GuestEventTransfer(otherWorkspace).transferred();
    expect(bookingProofs[2]).not.toBe(bookingProofs[0]);
    expect(events[3]?.guestSecret).not.toBe(events[0]?.guestSecret);
});
