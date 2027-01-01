import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { TemporaryGameFeed, type TemporaryGameObservation } from '@shared-web/game/temporary-game-feed.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

const auth = vi.hoisted(() => ({ session: vi.fn(), onChange: vi.fn((_: () => void) => () => {}), request: vi.fn() }));
vi.mock('@shared-web/browser/rallar.ts', () => ({ rallar: { session: auth.session, auth: { onChange: auth.onChange } } }));
vi.mock('@shared-web/browser/api/send-api-http-request.ts', () => ({ sendApiHttpRequest: auth.request }));

const roomRef = { applicationId: 'rallar-cards', workspaceId: 'default', groupId: 'room' };
const sessionId = 'first';

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('document', new EventTarget());
    vi.stubGlobal('location', { origin: 'https://cards.example' });
    auth.session.mockReturnValue({ sessionId, guestRoom: roomRef });
    auth.request.mockReset();
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('clears a private hand on account change and drops an outstanding previous-seat delivery', async () => {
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
    }
});

const hand = { revision: 1, view: 'private' };

async function readAfter(failure: Error) {
    const published: TemporaryGameObservation<ApiJsonValue>[] = [];
    auth.request.mockResolvedValueOnce(hand).mockRejectedValue(failure);
    const feed = new TemporaryGameFeed({
        seat: { roomRef, sessionId, invitationSecret: undefined },
        decodeView: (value) => value,
        publish: (observation) => published.push(observation)
    });
    feed.start();
    await vi.advanceTimersByTimeAsync(10000);
    return { feed, published };
}

it.each([
    ['a network error', new TypeError('Failed to fetch')],
    ['a server failure', new ApiHttpError('GET', '/api/games', 503, '')]
])('keeps the game and says that it is retrying through %s', async (_, failure) => {
    const { feed, published } = await readAfter(failure);
    try {
        expect(published.map((observation) => observation.snapshot)).toEqual(published.map(() => hand));
        expect(published.at(-1)).toMatchObject({ reconnecting: true });
        auth.request.mockResolvedValue({ revision: 2, view: 'newer' });
        await vi.advanceTimersByTimeAsync(10000);
        expect(published.at(-1)).toMatchObject({ snapshot: { revision: 2, view: 'newer' }, reconnecting: false });
    }
    finally {
        feed.stop();
    }
});

it('keeps the game when a read gets no answer in time', async () => {
    const { feed, published } = await readAfter(new TypeError('Failed to fetch'));
    try {
        auth.request.mockResolvedValueOnce(hand);
        await vi.advanceTimersByTimeAsync(10000);
        auth.request.mockImplementation(({ options }: { options: { signal: AbortSignal; }; }) =>
            new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)))
        );
        await vi.advanceTimersByTimeAsync(10000);
        expect(published.at(-1)).toMatchObject({ snapshot: hand, reconnecting: true });
    }
    finally {
        feed.stop();
    }
});

it.each([401, 403])('removes the private view when the server ends access with %i', async (status) => {
    const { feed, published } = await readAfter(new ApiHttpError('GET', '/api/games', status, ''));
    try {
        expect(published.at(-1)).toMatchObject({ snapshot: undefined });
    }
    finally {
        feed.stop();
    }
});
