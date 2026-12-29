import { expect, it, vi } from 'vitest';

import { TemporaryGameFeed, type TemporaryGameObservation } from '@shared-web/game/temporary-game-feed.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

const auth = vi.hoisted(() => ({ session: vi.fn(), onChange: vi.fn(), request: vi.fn() }));
vi.mock('@shared-web/browser/rallar.ts', () => ({ rallar: { session: auth.session, auth: { onChange: auth.onChange } } }));
vi.mock('@shared-web/browser/api/send-api-http-request.ts', () => ({ sendApiHttpRequest: auth.request }));

it('clears a private hand on account change and drops an outstanding previous-seat delivery', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('document', new EventTarget());
    vi.stubGlobal('location', { origin: 'https://cards.example' });
    const roomRef = { applicationId: 'rallar-cards', workspaceId: 'default', groupId: 'room' };
    const sessionId = 'first';
    const visible: { snapshot?: TemporaryGameObservation<ApiJsonValue>['snapshot']; } = {};
    const decoded = new Set<ApiJsonValue>();
    function decodeView(value: ApiJsonValue) {
        decoded.add(value);
        return value;
    }
    function publish({ snapshot }: TemporaryGameObservation<ApiJsonValue>) {
        visible.snapshot = snapshot;
    }
    const delivery = Promise.withResolvers<object>();
    auth.session.mockReturnValue({ sessionId, guestRoom: roomRef });
    let pending: AbortSignal | undefined;
    const changes = new EventTarget();
    auth.onChange.mockImplementation((listener: () => void) => {
        changes.addEventListener('change', listener);
        return () => changes.removeEventListener('change', listener);
    });
    auth.request.mockResolvedValueOnce({ revision: 1, view: 'private' }).mockImplementation(({ options }: { options: { signal: AbortSignal; }; }) => {
        pending = options.signal;
        return delivery.promise;
    });
    const feed = new TemporaryGameFeed({ seat: { roomRef, sessionId, invitationSecret: undefined }, decodeView, publish });
    try {
        feed.start();
        await vi.advanceTimersByTimeAsync(1250);
        expect(pending?.aborted).toBe(false);
        expect(visible.snapshot).toEqual({ revision: 1, view: 'private' });
        auth.session.mockReturnValue({ sessionId: 'replacement', guestRoom: roomRef });
        changes.dispatchEvent(new Event('change'));
        expect(pending?.aborted).toBe(true);
        expect(visible.snapshot).toBeUndefined();
        delivery.resolve({ revision: 2, view: 'late' });
        await vi.advanceTimersByTimeAsync(1250);
        expect(decoded).toEqual(new Set(['private']));
        expect(pending?.aborted).toBe(true);
        expect(visible.snapshot).toBeUndefined();
    }
    finally {
        feed.stop();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
