import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { GuestSessionBooking } from '@shared-web/browser/rooms/sessions/guest-session-booking.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

afterEach(() => vi.unstubAllGlobals());

it('restores the browser proof and lost reservation request, then accepts a fresh decision after withdrawal', async () => {
    const room = { applicationId: 'club', workspaceId: 'north', groupId: 'session' };
    const requests: { url: string; guestSecret: string }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        requests.push({ url, guestSecret: JSON.parse(String(init.body)).guestSecret });
        if (requests.length === 1) throw new TypeError('lost response');
        return Response.json({ accepted: true });
    });
    await expect(new GuestSessionBooking(room).change('reserve', 1)).rejects.toThrow('lost response');
    const recovered = new GuestSessionBooking(room);
    await recovered.change('reserve', 1);
    await recovered.change('withdraw', 1);
    await recovered.change('reserve', 1);
    expect(requests[1]).toEqual(requests[0]);
    expect(new Set(requests.map(x => x.guestSecret)).size).toBe(1);
    expect(new Set(requests.map(x => x.url)).size).toBe(3);
    expect(requests[0].url.includes(requests[0].guestSecret)).toBe(false);
});

it('starts a new reservation after an authoritative rejection releases the retry identity', async () => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
        requests.push(url);
        return requests.length === 1 ? Response.json({error: 'Room full'}, {status: 400}) : Response.json({accepted: true});
    });
    const booking = new GuestSessionBooking({applicationId: 'club', workspaceId: 'north', groupId: 'full-room'});
    await expect(booking.change('reserve', 1)).rejects.toThrow();
    await booking.change('reserve', 1);
    expect(requests[1]).not.toEqual(requests[0]);
});

it('recovers a lost code-issue response and replaces the code only after acknowledgement', async () => {
    const room = { applicationId: 'club', workspaceId: 'north', groupId: 'transfer' };
    const requests: { url: string; code: string }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        requests.push({ url, code: JSON.parse(String(init.body)).transferCode });
        if (requests.length === 1) throw new TypeError('lost response');
        return Response.json({ accepted: true });
    });
    await expect(new GuestSessionBooking(room).issueTransfer(1)).rejects.toThrow('lost response');
    const restored = new GuestSessionBooking(room);
    expect(await restored.issueTransfer(1)).toEqual(requests[0].code);
    expect(requests[1]).toEqual(requests[0]);
    expect(await restored.issueTransfer(1)).not.toEqual(requests[0].code);
    expect(requests[2].url).not.toEqual(requests[0].url);
});

it('authenticates the booking socket with the preview proof in the first frame and releases it on disposal', async () => {
    const room = { applicationId: 'club', workspaceId: 'north', groupId: 'watch' };
    const opened = Promise.withResolvers<Socket>();
    const firstFrame = Promise.withResolvers<string>();
    const closed = Promise.withResolvers<void>();
    let previewProof: string | undefined;
    class Socket extends EventTarget {
        readonly url: URL;
        constructor(url: string | URL) {
            super();
            this.url = new URL(url);
            opened.resolve(this);
        }
        send(frame: string): void { firstFrame.resolve(frame); }
        close(): void { closed.resolve(); }
    }
    vi.stubGlobal('WebSocket', Socket);
    vi.stubGlobal('location', new URL('https://example.test/'));
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        previewProof = JSON.parse(String(init.body)).guestSecret;
        return Response.json({}, { status: 404 });
    });

    const booking = new GuestSessionBooking(room);
    await booking.preview();
    expect(typeof previewProof === 'string' && /^[0-9a-f]{64}$/.test(previewProof)).toBe(true);
    let previewIsStale = false;
    const stop = booking.watch(() => { previewIsStale = true; });
    const socket = await opened.promise;
    expect(socket.url.href).toBe('wss://example.test/api/state/apps/club/workspaces/north/groups/watch/session/guest/watch');
    socket.dispatchEvent(new Event('open'));
    expect((await firstFrame.promise) === previewProof).toBe(true);
    for (const data of ['ready', 'changed']) {
        previewIsStale = false;
        socket.dispatchEvent(new MessageEvent('message', { data }));
        expect(previewIsStale).toBe(true);
    }
    stop();
    await closed.promise;
    previewIsStale = false;
    socket.dispatchEvent(new MessageEvent('message', { data: 'changed' }));
    expect(previewIsStale).toBe(false);
});

it('issues a fresh code after cancelling a transfer whose issue response was lost', async () => {
    const requests: { action: string; code?: string }[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        const { action, transferCode } = JSON.parse(String(init.body));
        requests.push({ action, code: transferCode });
        if (requests.length === 1) throw new TypeError('lost issue acknowledgement');
        return Response.json({ accepted: true });
    });
    const booking = new GuestSessionBooking({ applicationId: 'club', workspaceId: 'north', groupId: 'cancelled' });
    await expect(booking.issueTransfer(1)).rejects.toThrow('lost issue acknowledgement');
    await booking.cancelTransfer(1);
    const replacement = await booking.issueTransfer(1);
    expect(replacement).not.toBe(requests[0].code);
});

it('resubmits a lost redemption with the same proof and request identity after reopening', async () => {
    const room = { applicationId: 'club', workspaceId: 'north', groupId: 'receiving' };
    const requests: { url: string; body: string }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        requests.push({ url, body: String(init.body) });
        if (requests.length === 1) throw new TypeError('lost redemption acknowledgement');
        return Response.json({ accepted: true });
    });
    await expect(new GuestSessionBooking(room).redeemTransfer('45nw7b5mn4tx', 1)).rejects.toThrow('lost redemption acknowledgement');
    await new GuestSessionBooking(room).redeemTransfer('45NW7B5MN4TX', 1);
    expect(requests[1]).toEqual(requests[0]);
    expect(JSON.parse(requests[1].body)).toMatchObject({ transferCode: '45NW7B5MN4TX', action: 'redeem-transfer' });
});

it('claims an answered seat again under the same proof and request identity after a reload', async () => {
    const room = { applicationId: 'club', workspaceId: 'north', groupId: 'admitted' };
    const access = {
        clientId: 'guest-' + 'a'.repeat(64),
        sessionId: 'guest-session-' + 'b'.repeat(64),
        accessToken: 'guest.v1.admitted',
        issuedAtEpochMs: 1,
        expiresAtEpochMs: 1 + ROOM_GUEST_LIFETIME_MS
    };
    const requests: { url: string; body: string }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        requests.push({ url, body: String(init.body) });
        return Response.json(access);
    });
    expect(await new GuestSessionBooking(room).claim(1)).toEqual(access);
    expect(await new GuestSessionBooking(room).claim(1)).toEqual(access);
    expect(requests[1]).toEqual(requests[0]);
});

it('retries acceptance of the same scheduled offer, while a later offer has its own decision identity', async () => {
    const room = { applicationId: 'club', workspaceId: 'north', groupId: 'waitlist' };
    const requests: { url: string; action: string; offerRevision: number }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const { action, offerRevision } = JSON.parse(String(init.body));
        requests.push({ url, action, offerRevision });
        if (action === 'accept-offer' && offerRevision === 2) throw new TypeError('response lost');
        return Response.json({ accepted: true });
    });
    const booking = new GuestSessionBooking(room);
    await booking.change('wait', 1);
    await expect(booking.acceptOffer(1, 2)).rejects.toThrow('response lost');
    await expect(new GuestSessionBooking(room).acceptOffer(1, 2)).rejects.toThrow('response lost');
    await booking.acceptOffer(1, 3);
    expect(requests[1]).toEqual(requests[2]);
    expect(requests[3].url).not.toBe(requests[2].url);
    expect(requests[3]).toMatchObject({ action: 'accept-offer', offerRevision: 3 });
    await booking.change('reconfirm', 2);
    expect(requests.at(-1)?.action).toBe('reconfirm');
});

it('enrols only the guest and reviewed schedule for seat alerts and withdraws consent independently', async () => {
    const room = { applicationId: 'club', workspaceId: 'north', groupId: 'alerts' };
    const changes: { action: string; expectedScheduleRevision: number; subscription?: { endpoint: string } }[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        changes.push(JSON.parse(String(init.body)));
        expect(new Headers(init.headers).has('authorization')).toBe(false);
        return Response.json({ accepted: true });
    });
    const booking = new GuestSessionBooking(room);
    const subscription = { endpoint: 'https://fcm.googleapis.com/push/test', p256dh: 'test', auth: 'test' };
    await booking.setAlerts(3, subscription);
    await booking.setAlerts(3, null);
    expect(changes[0]).toMatchObject({ action: 'enable-seat-alerts', subscription, expectedScheduleRevision: 3 });
    expect(changes[1]).toMatchObject({ action: 'disable-seat-alerts', expectedScheduleRevision: 3 });
});

it('a guest reviews the exact prior queue or seat before switching and preserves the offer revision', async () => {
    const room = { applicationId: 'club', workspaceId: 'north', groupId: 'standby' };
    const old = { ...room, groupId: 'other-room' };
    const requests: object[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        requests.push(JSON.parse(String(init.body)));
        return Response.json({ accepted: true });
    });
    const booking = new GuestSessionBooking(room);
    await booking.confirmStandby(1, old);
    await booking.acceptStandby(1, 9, old);
    expect(requests).toMatchObject([
        { action: 'confirm-standby', previousStandbyRoom: old, expectedScheduleRevision: 1 },
        { action: 'accept-standby', previousSeatRoom: old, offerRevision: 9, expectedScheduleRevision: 1 }
    ]);
});

it('retries the reviewed standby choice after reopening and sends a fresh request when the previous room is cleared', async () => {
    const room = { applicationId: 'club', workspaceId: 'north', groupId: 'standby-retry' };
    const previous = { ...room, groupId: 'court.a' };
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        urls.push(url);
        if (JSON.parse(String(init.body)).previousStandbyRoom) {
            throw new TypeError('response lost');
        }
        return Response.json({ accepted: true });
    });

    await expect(new GuestSessionBooking(room).confirmStandby(1, previous)).rejects.toThrow('response lost');
    const reopened = new GuestSessionBooking(room);
    await expect(reopened.confirmStandby(1, previous)).rejects.toThrow('response lost');
    await reopened.confirmStandby(1);

    expect(urls[1]).toBe(urls[0]);
    expect(urls[2]).toEqual(expect.any(String));
    expect(urls[2]).not.toBe(urls[1]);
});

it('identifies one anonymous booking player per application and workspace while keeping room decisions distinct', async () => {
    const ref = { applicationId: 'club', workspaceId: 'scoped', groupId: 'a' };
    const proofs: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        proofs.push(JSON.parse(String(init.body)).guestSecret);
        return Response.json({ accepted: true });
    });
    for (const room of [ref, { ...ref, groupId: 'b' }, { ...ref, workspaceId: 'other' }]) {
        await new GuestSessionBooking(room).confirmStandby(1);
    }
    expect(proofs[0] === proofs[1]).toBe(true);
    expect(proofs[0] === proofs[2]).toBe(false);
});
