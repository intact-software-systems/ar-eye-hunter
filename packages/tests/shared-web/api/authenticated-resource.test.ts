import { ApiTransportError } from '@shared-web/browser/api/api-transport-error.ts';
import { AuthenticatedResource } from '@shared-web/browser/api/authenticated-resource.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { CommandTimedOutError } from '@shared/cache/Command.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

import { createManualTimers } from '../../shared/resilience/manual-timers.ts';

interface View {
    readonly name: string;
}
interface Request {
    name: string;
}
interface ResourceBrowser {
    readonly owner: AuthenticatedResource<View, Request>;
    readonly api: {
        readonly read: Mock<AuthenticatedResource.Api<View, Request>['read']>;
        readonly change: Mock<AuthenticatedResource.Api<View, Request>['change']>;
    };
    readonly timers: Timers;
    login(next: AuthSession | undefined, reason?: RallarAuthState['reason']): void;
    invalidate(): void;
}
const alice: AuthSession = {
    clientId: 'alice',
    username: 'alice',
    sessionId: 'alice-session',
    accessToken: 'test',
    expiresAtEpochMs: 9999999999999
};
const guest: AuthSession = {
    ...alice,
    clientId: 'guest',
    sessionId: 'guest-session',
    guestRoom: { applicationId: 'game', workspaceId: 'default', groupId: 'lobby' }
};
const NO_ANSWER = 'No answer from the server. Check your connection and try again.';
const cleanups: (() => void)[] = [];
afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
});

function browser(timers: Timers = createDefaultTimers()): ResourceBrowser {
    let session: AuthSession | undefined = alice;
    const auth = new SynchronousNotifications<RallarAuthState>((error) => {
        throw error;
    });
    const changes = new SynchronousNotifications<void>((error) => {
        throw error;
    });
    const api = {
        read: vi.fn<AuthenticatedResource.Api<View, Request>['read']>(async ({ session }) => ({ name: session.clientId })),
        change: vi.fn<AuthenticatedResource.Api<View, Request>['change']>(async () => null)
    };
    const owner = new AuthenticatedResource(
        {
            auth: { session: () => session, onChange: (listener) => auth.subscribe(listener).unsubscribe },
            activity: { isActive: () => true, onChange: () => () => {} },
            timers,
            createId: () => crypto.randomUUID()
        },
        {
            scope: { applicationId: 'game', workspaceId: 'default' },
            changeResult: 'read',
            subscribeRefresh: (listener) => changes.subscribe(listener).unsubscribe
        },
        api
    );
    cleanups.push(() => owner.stop());
    return {
        owner,
        api,
        timers,
        invalidate: () => changes.publishLatest(undefined),
        login(next: AuthSession | undefined, reason: RallarAuthState['reason'] = next ? 'login' : 'logout') {
            session = next;
            auth.publishLatest({ authenticated: next !== undefined, reason, session: next });
        }
    };
}

describe('authenticated resource command lifetime', () => {
    it('retains immutable command identity after an uncertain write and fences an older read', async () => {
        const test = browser();
        await test.owner.start();
        const late = Promise.withResolvers<View>();
        const started = Promise.withResolvers<void>();
        test.api.read.mockImplementationOnce(() => {
            started.resolve();
            return late.promise;
        });
        const read = test.owner.refresh();
        await started.promise;
        test.api.change.mockRejectedValueOnce(new Error('Lost response'));
        const request = { name: 'original' };
        await test.owner.act(request);
        request.name = 'mutated';
        late.resolve({ name: 'stale' });
        await read;
        expect(test.owner.getState()).toMatchObject({ view: { name: 'alice' }, retryPending: true });
        await test.owner.act({ name: 'replacement' });
        expect(test.api.change).toHaveBeenCalledTimes(1);
        await test.owner.retry();
        expect(test.api.change.mock.calls[1]?.[0]).toEqual(test.api.change.mock.calls[0]?.[0]);
        expect(test.api.change.mock.calls[1]?.[0].request).toEqual({ name: 'original' });
        expect(test.owner.getState()).toMatchObject({ busy: false, retryPending: false, error: null });
    });

    it('does not let a late write clear a replacement account command or expose its result', async () => {
        const test = browser();
        await test.owner.start();
        const late = Promise.withResolvers<string | null>();
        test.api.change.mockReturnValueOnce(late.promise);
        const write = test.owner.act({ name: 'alice-command' });
        test.login({ ...alice, clientId: 'bob', sessionId: 'bob-session' });
        await test.owner.refresh();
        test.api.change.mockRejectedValueOnce(new Error('Bob response lost'));
        await test.owner.act({ name: 'bob-command' });
        late.resolve('Alice refusal');
        await write;
        expect(test.owner.getState()).toMatchObject({ view: { name: 'bob' }, error: 'Bob response lost', retryPending: true });
        await test.owner.retry();
        expect(test.api.change.mock.calls[2]?.[0]).toEqual(test.api.change.mock.calls[1]?.[0]);
        test.login(undefined);
        expect(test.owner.getState()).toEqual({ view: null, busy: false, retryPending: false, error: null });
    });

    it('discards an in-flight read after stop and restarts with fresh account state', async () => {
        const test = browser();
        const late = Promise.withResolvers<View>();
        const started = Promise.withResolvers<void>();
        test.api.read.mockImplementationOnce(() => {
            started.resolve();
            return late.promise;
        });
        const start = test.owner.start();
        await started.promise;
        const queued = test.owner.refresh();
        test.owner.stop();
        await test.owner.start();
        late.resolve({ name: 'stopped' });
        await Promise.all([start, queued]);
        expect(test.owner.getState().view).toEqual({ name: 'alice' });
        // Stopping cancels the pending old-generation read rather than sending it.
        expect(test.api.read).toHaveBeenCalledTimes(2);
    });
});

it.each([
    [401, 'Your session has ended. Sign in to continue.'],
    [403, 'API POST /private-command failed: 403 Refused']
])('clears private state and pending work immediately when an action loses authority (%s)', async (status, error) => {
    const test = browser();
    await test.owner.start();
    test.api.change.mockRejectedValueOnce(new ApiHttpError('POST', '/private-command', status, 'Refused'));
    await test.owner.act({ name: 'change' });
    expect(test.owner.getState()).toEqual({ view: null, busy: false, retryPending: false, error });
});

it('discards an uncertain command when a subsequent read discovers revoked authority', async () => {
    const test = browser();
    await test.owner.start();
    test.api.change.mockRejectedValueOnce(new Error('Response lost'));
    await test.owner.act({ name: 'change' });
    expect(test.owner.getState().retryPending).toBe(true);
    test.api.read.mockRejectedValueOnce(new ApiHttpError('GET', '/private-evidence', 403, 'Refused'));
    await test.owner.refresh();
    expect(test.owner.getState()).toMatchObject({ view: null, busy: false, retryPending: false });
    expect(test.owner.getState().error).toContain('403');
});

describe('the end of a guest seat', () => {
    async function startAsGuest(): Promise<ResourceBrowser> {
        const test = browser();
        test.login(guest);
        await test.owner.start();
        expect(test.owner.getState()).toMatchObject({ view: { name: 'guest' }, error: null });
        return test;
    }
    const seatEnded = {
        view: null,
        busy: false,
        retryPending: false,
        error: 'Your seat has ended. Open a new invitation or sign in to continue.'
    };

    it.each(['expired', 'unauthorized'] as const)('is told by a running resource (%s)', async (reason) => {
        const test = await startAsGuest();
        test.login(undefined, reason);
        expect(test.owner.getState()).toEqual(seatEnded);
    });

    it('is told in place of the refusal that a read met first', async () => {
        const test = await startAsGuest();
        test.api.read.mockRejectedValueOnce(new ApiHttpError('GET', '/private-event', 403, 'Refused'));
        await test.owner.refresh();
        expect(test.owner.getState().error).toContain('403');
        test.login(undefined, 'expired');
        expect(test.owner.getState()).toEqual(seatEnded);
    });

    it('is told by a resource that is started again after it, until another player signs in', async () => {
        const test = await startAsGuest();
        test.owner.stop();
        test.login(undefined, 'expired');
        for (let start = 0; start < 2; start++) {
            await test.owner.start();
            await test.owner.refresh();
            expect(test.owner.getState()).toEqual(seatEnded);
            test.owner.stop();
        }
        await test.owner.start();
        test.login(alice);
        await vi.waitFor(() => expect(test.owner.getState()).toMatchObject({ view: { name: 'alice' }, error: null }));
        test.login(undefined);
        test.owner.stop();
        await test.owner.start();
        expect(test.owner.getState()).toMatchObject({ view: null, error: null });
    });

    it('is told once, and a listener may stop the resource on it', async () => {
        const test = await startAsGuest();
        const errors: (string | null)[] = [];
        test.owner.onChange(({ view, error }) => {
            if (view === null) {
                errors.push(error);
                test.owner.stop();
            }
        });
        test.login(undefined, 'expired');
        expect(errors[0]).toBe(seatEnded.error);
        expect(test.owner.getState()).toMatchObject({ view: null, error: null });
        await expect(test.owner.start()).resolves.toBeUndefined();
    });

    it('is not told to a guest who left, nor by a resource that never had a session', async () => {
        const left = await startAsGuest();
        left.login(undefined, 'logout');
        expect(left.owner.getState()).toMatchObject({ view: null, error: null });
        const signedOut = browser();
        signedOut.login(undefined);
        await signedOut.owner.start();
        expect(signedOut.owner.getState()).toMatchObject({ view: null, error: null });
    });
});

describe('the end of a registered player\'s session', () => {
    const sessionEnded = {
        view: null,
        busy: false,
        retryPending: false,
        error: 'Your session has ended. Sign in to continue.'
    };

    it.each(['expired', 'unauthorized'] as const)('is told until the next session, also after a restart (%s)', async (reason) => {
        const test = browser();
        await test.owner.start();
        test.login(undefined, reason);
        expect(test.owner.getState()).toEqual(sessionEnded);
        test.owner.stop();
        expect(test.owner.getState().error).toBeNull();
        await test.owner.start();
        await test.owner.refresh();
        expect(test.owner.getState()).toEqual(sessionEnded);
        test.login(alice);
        await vi.waitFor(() => expect(test.owner.getState()).toMatchObject({ view: { name: 'alice' }, error: null }));
    });

    it('is told once', async () => {
        const test = browser();
        await test.owner.start();
        const errors: (string | null)[] = [];
        test.owner.onChange(({ error }) => errors.push(error));
        test.login(undefined, 'expired');
        test.login(undefined, 'unauthorized');
        expect(errors).toEqual([null, sessionEnded.error]);
    });

    it.each(['logout', 'replaced'] as const)('is not told when the page left the session by itself (%s)', async (reason) => {
        const test = browser();
        await test.owner.start();
        test.login(undefined, reason);
        expect(test.owner.getState()).toMatchObject({ view: null, error: null });
        test.owner.stop();
        await test.owner.start();
        expect(test.owner.getState()).toMatchObject({ view: null, error: null });
    });
});

describe('a request refused with 401', () => {
    const refusal = new ApiHttpError('GET', '/api/parties/game', 401, '{"type":"api-mutation-failure"}');

    it.each([
        ['tells a registered player that the session has ended', alice, 'Your session has ended. Sign in to continue.'],
        ['does not tell a guest, whose seat may stand, that it has ended', guest, refusal.message]
    ])('%s, for a read and for an action', async (_player, session, error) => {
        const test = browser();
        test.login(session);
        await test.owner.start();
        test.api.read.mockRejectedValueOnce(refusal);
        await test.owner.refresh();
        expect(test.owner.getState()).toMatchObject({ view: null, busy: false, error });
        await test.owner.refresh();
        expect(test.owner.getState()).toMatchObject({ view: { name: session.clientId }, error: null });
        test.api.change.mockRejectedValueOnce(refusal);
        await test.owner.act({ name: 'change' });
        expect(test.owner.getState()).toMatchObject({ view: null, busy: false, retryPending: false, error });
        test.login(undefined, 'logout');
        expect(test.owner.getState()).toMatchObject({ view: null, error: null });
    });
});

describe('authenticated resource refresh coverage', () => {
    it('covers changes arriving during a read with one trailing read for the burst', async () => {
        const test = browser();
        await test.owner.start();
        const started = Promise.withResolvers<void>();
        const older = Promise.withResolvers<View>();
        test.api.read.mockImplementationOnce(() => {
            started.resolve();
            return older.promise;
        });
        const first = test.owner.refresh();
        await started.promise;
        test.api.read.mockResolvedValue({ name: 'updated-party' });
        const burst = [test.owner.refresh(), test.owner.refresh(), test.owner.refresh()];
        older.resolve({ name: 'older-party' });
        await Promise.all([first, ...burst]);
        expect(test.owner.getState().view).toEqual({ name: 'updated-party' });
        // Network coalescing is the contract: initial, held read, one trailing read.
        expect(test.api.read).toHaveBeenCalledTimes(3);
    });

    it('recovers a failed older read when a later change requests fresh state', async () => {
        const test = browser();
        await test.owner.start();
        const started = Promise.withResolvers<void>();
        const older = Promise.withResolvers<View>();
        test.api.read.mockImplementationOnce(() => {
            started.resolve();
            return older.promise;
        });
        const first = test.owner.refresh();
        await started.promise;
        test.api.read.mockResolvedValue({ name: 'recovered-party' });
        const changed = test.owner.refresh();
        older.reject(new Error('Read disconnected'));
        await Promise.all([first, changed]);
        expect(test.owner.getState()).toMatchObject({ view: { name: 'recovered-party' }, error: null });
    });
});

it('starts replacement-account reads without waiting for old account refreshes', async () => {
    const test = browser();
    await test.owner.start();
    const started = Promise.withResolvers<void>();
    const older = Promise.withResolvers<View>();
    test.api.read.mockImplementationOnce(() => {
        started.resolve();
        return older.promise;
    });
    const first = test.owner.refresh();
    await started.promise;
    const queued = test.owner.refresh();
    test.login({ ...alice, clientId: 'bob', sessionId: 'bob-session' });
    await test.owner.refresh();
    expect(test.owner.getState().view).toEqual({ name: 'bob' });
    older.resolve({ name: 'private-alice' });
    await Promise.all([first, queued]);
    expect(test.owner.getState().view).toEqual({ name: 'bob' });
    // Queued work must never issue another request using the replaced credentials.
    expect(test.api.read.mock.calls.filter(([request]) => request.session.clientId === 'alice')).toHaveLength(2);
});

it('subscribes before reading, covers a push during that read, and detaches on stop', async () => {
    const test = browser();
    const started = Promise.withResolvers<void>();
    const older = Promise.withResolvers<View>();
    test.api.read.mockImplementationOnce(() => {
        started.resolve();
        return older.promise;
    });
    const start = test.owner.start();
    await started.promise;
    test.api.read.mockResolvedValue({ name: 'pushed' });
    test.invalidate();
    test.invalidate();
    older.resolve({ name: 'before-push' });
    await start;
    await vi.waitFor(() => expect(test.owner.getState().view).toEqual({ name: 'pushed' }));
    expect(test.api.read).toHaveBeenCalledTimes(2);
    test.owner.stop();
    test.invalidate();
    await Promise.resolve();
    expect(test.api.read).toHaveBeenCalledTimes(2);
});

describe('authenticated resource error lifetime', () => {
    it('keeps a command refusal through background reads until the user refreshes, and clears a failed read on success', async () => {
        const test = browser();
        await test.owner.start();
        test.api.change.mockResolvedValueOnce('This invitation is no longer available.');
        await test.owner.act({ name: 'join' });
        test.api.read.mockResolvedValueOnce({ name: 'after-push' });
        test.invalidate();
        await vi.waitFor(() => expect(test.owner.getState().view).toEqual({ name: 'after-push' }));
        expect(test.owner.getState().error).toBe('This invitation is no longer available.');
        await test.owner.refresh();
        expect(test.owner.getState().error).toBeNull();
        test.api.read.mockRejectedValueOnce(new Error('Read failed'));
        test.invalidate();
        await vi.waitFor(() => expect(test.owner.getState().error).toBe('Read failed'));
        test.invalidate();
        await vi.waitFor(() => expect(test.owner.getState()).toMatchObject({ view: { name: 'alice' }, error: null }));
    });
});

describe('authenticated resource read recovery', () => {
    it('reads again after a timed-out read until the view arrives', async () => {
        const timers = createManualTimers(0);
        const test = browser(timers);
        const reads = logReads(test, [new CommandTimedOutError(5000), new ApiTransportError('Failed to fetch')]);
        const started = test.owner.start();
        await timers.advance(0);
        await started;
        expect(test.owner.getState()).toMatchObject({ view: null, error: NO_ANSWER });
        await timers.advance(1000);
        await vi.waitFor(() => expect(reads).toHaveLength(2));
        expect(test.owner.getState()).toMatchObject({ view: null, error: NO_ANSWER });
        await timers.advance(2000);
        await vi.waitFor(() => expect(test.owner.getState()).toMatchObject({ view: { name: 'alice' }, error: null }));
        expect(reads).toEqual(['Command timed out after 5000 ms at 0', 'Failed to fetch at 1000', 'alice at 3000']);
        expect(timers.pendingCount()).toBe(0);
    });

    it('does not read again after a refusal, and stop ends a scheduled read', async () => {
        const timers = createManualTimers(0);
        const refused = browser(timers);
        const refusedReads = logReads(refused, [new ApiHttpError('GET', '/view', 404, 'Not found')]);
        const started = refused.owner.start();
        await timers.advance(0);
        await started;
        await timers.advance(60_000);
        const stopped = browser(timers);
        const stoppedReads = logReads(stopped, [new ApiTransportError('Failed to fetch')]);
        const restarted = stopped.owner.start();
        await timers.advance(0);
        await restarted;
        stopped.owner.stop();
        await timers.advance(60_000);
        expect(refusedReads).toEqual([expect.stringMatching(/ at 0$/)]);
        expect(stoppedReads).toEqual(['Failed to fetch at 60000']);
        expect(timers.pendingCount()).toBe(0);
    });
});

/** Each read fails with the next failure, then answers the view; the log names each read's outcome and time. */
function logReads(test: ResourceBrowser, failures: Error[]): string[] {
    const reads: string[] = [];
    test.api.read.mockImplementation(async ({ session }) => {
        const failure = failures.shift();
        const nowMs = test.timers.nowMs();
        reads.push((failure?.message ?? session.clientId) + ' at ' + nowMs);
        if (failure) {
            throw failure;
        }
        return { name: session.clientId };
    });
    return reads;
}
