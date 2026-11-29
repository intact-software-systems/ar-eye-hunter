import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { GuestSessionBooking } from '@shared-web/browser/rooms/sessions/guest-session-booking.ts';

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

it('authenticates a watch in its first frame and rereads after connecting without putting the proof in the URL', async () => {
    const sockets: Socket[] = [];
    class Socket extends EventTarget {
        readonly send = vi.fn();
        readonly close = vi.fn();
        readonly url: string;
        constructor(url: string | URL) { super(); this.url = String(url); sockets.push(this); }
    }
    vi.stubGlobal('WebSocket', Socket);
    vi.stubGlobal('location', new URL('https://example.test/'));
    const booking = new GuestSessionBooking({ applicationId: 'club', workspaceId: 'north', groupId: 'watch' });
    const refresh = vi.fn();
    const stop = booking.watch(refresh);
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    const socket = sockets[0];
    socket.dispatchEvent(new Event('open'));
    await vi.waitFor(() => expect(socket.send).toHaveBeenCalledOnce());
    expect(socket.url).not.toContain(socket.send.mock.calls[0][0]);
    socket.dispatchEvent(new MessageEvent('message', { data: 'ready' }));
    socket.dispatchEvent(new MessageEvent('message', { data: 'changed' }));
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
    socket.dispatchEvent(new MessageEvent('message', { data: 'changed' }));
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(socket.close).toHaveBeenCalledOnce();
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
