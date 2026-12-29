import { expect, it, vi } from 'vitest';

import { TemporaryGameFeed } from '@shared-web/game/temporary-game-feed.ts';

const auth = vi.hoisted(() => ({ session: vi.fn(), onChange: vi.fn(), request: vi.fn() }));
vi.mock('@shared-web/browser/rallar.ts', () => ({ rallar: { session: auth.session, auth: { onChange: auth.onChange } } }));
vi.mock('@shared-web/browser/api/send-api-http-request.ts', () => ({ sendApiHttpRequest: auth.request }));

it('clears a private hand on account change and drops an outstanding previous-seat delivery', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('document', new EventTarget());
    vi.stubGlobal('location', { origin: 'https://cards.example' });
    const roomRef = { applicationId: 'rallar-cards', workspaceId: 'default', groupId: 'room' };
    const sessionId = 'first';
    const publish = vi.fn();
    const decodeView = vi.fn((value) => value);
    const delivery = Promise.withResolvers<object>();
    auth.session.mockReturnValue({ sessionId, guestRoom: roomRef });
    auth.request.mockResolvedValueOnce({ revision: 1, view: 'private' }).mockReturnValueOnce(delivery.promise);
    const feed = new TemporaryGameFeed({ seat: { roomRef, sessionId, invitationSecret: undefined }, decodeView, publish });
    try {
        feed.start();
        await vi.advanceTimersByTimeAsync(1250);
        expect(auth.request).toHaveBeenCalledTimes(2);
        expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ snapshot: { revision: 1, view: 'private' } }));
        auth.session.mockReturnValue({ sessionId: 'replacement', guestRoom: roomRef });
        auth.onChange.mock.calls[0][0]();
        expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ snapshot: undefined }));
        delivery.resolve({ revision: 2, view: 'late' });
        await vi.advanceTimersByTimeAsync(1250);
        expect(decodeView).toHaveBeenCalledTimes(1);
        expect(auth.request).toHaveBeenCalledTimes(2);
    }
    finally {
        feed.stop();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
