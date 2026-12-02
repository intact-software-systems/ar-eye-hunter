import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { GuestSessionBooking } from '@shared-web/browser/rooms/sessions/guest-session-booking.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';

afterEach(() => vi.unstubAllGlobals());

it('uses the scheduled visitor proof in the same event and a different proof in another workspace', async () => {
    const lobby = { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'pickup' };
    const proofs: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, options: RequestInit) => {
        const body = JSON.parse(String(options.body));
        proofs.push(body.guestSecret);
        return Response.json(body.action ? { accepted: true } : { transferred: false });
    });
    await new GuestSessionBooking(lobby).change('reserve', 1);
    await new GuestEventTransfer(lobby).transferred();
    await new GuestEventTransfer({ ...lobby, workspaceId: crypto.randomUUID() }).transferred();
    expect(proofs[1]).toBe(proofs[0]);
    expect(proofs[2]).not.toBe(proofs[0]);
});
