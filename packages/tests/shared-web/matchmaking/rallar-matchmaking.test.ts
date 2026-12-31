import {
    afterEach,
    describe,
    expect,
    it,
    vi,
    type Mock
} from 'vitest';

import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import { RallarMatchmaking } from '@shared-web/browser/matchmaking/rallar-matchmaking.ts';
import type { RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { MatchmakingSnapshot } from '@shared/api/matchmaking/matchmaking-snapshot.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

interface BrowserFixture {
    readonly owner: RallarMatchmaking;
    readonly api: {
        readonly read: Mock<RallarMatchmaking.Api['read']>;
        readonly change: Mock<RallarMatchmaking.Api['change']>;
    };
    readonly enter: Mock<RallarMatchmaking.Dependencies['entry']['enter']>;
    state(state: MatchmakingSnapshot['state']): void;
    login(next: AuthSession | undefined): void;
    active(next: boolean): void;
    invalidate(): void;
}

const alice: AuthSession = { clientId: 'alice', username: 'alice', sessionId: 'alice-session', accessToken: 'test', expiresAtEpochMs: 9999999999999 };
const scope = { applicationId: 'game', workspaceId: 'default' };
const confirming: MatchmakingSnapshot['state'] = {
    status: 'confirming',
    searchId: 'alice-search',
    expiresAtEpochMs: 30000,
    leaderPrincipalId: 'alice',
    players: [{ principalId: 'alice', confirmed: false }, { principalId: 'bob', confirmed: false }]
};
const matched: MatchmakingSnapshot['state'] = {
    status: 'matched',
    searchId: 'alice-search',
    leaderPrincipalId: 'alice',
    roomRef: { ...scope, groupId: 'match-room' }
};
const cleanups: (() => void)[] = [];
afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
    vi.useRealTimers();
});

function browser(browserActivity?: BrowserActivity): BrowserFixture {
    let session: AuthSession | undefined = alice;
    let active = true;
    const auth = new SynchronousNotifications<RallarAuthState>((error) => {
        throw error;
    });
    const activity = new SynchronousNotifications<void>((error) => {
        throw error;
    });
    const changes = new SynchronousNotifications<void>((error) => {
        throw error;
    });
    const api = {
        read: vi.fn<RallarMatchmaking.Api['read']>(async ({ session }) => ({
            scope,
            principalId: session.clientId,
            observedAtEpochMs: 1000,
            state: { status: 'idle' }
        })),
        change: vi.fn<RallarMatchmaking.Api['change']>(async ({ request, requestId, session }) => ({
            scope,
            principalId: session.clientId,
            requestId,
            status: 'applied',
            searchId: request.searchId,
            code: null
        }))
    };
    const enter = vi.fn<RallarMatchmaking.Dependencies['entry']['enter']>();
    const owner = new RallarMatchmaking({
        auth: { session: () => session, onChange: (listener) => auth.subscribe(listener).unsubscribe },
        activity: browserActivity ?? { isActive: () => active, onChange: (listener) => activity.subscribe(listener).unsubscribe },
        api,
        onChanged: (listener) => changes.subscribe(listener).unsubscribe,
        entry: { enter },
        timers: createDefaultTimers(),
        createId: () => crypto.randomUUID()
    }, { scope });
    cleanups.push(() => owner.stop());
    return {
        owner,
        api,
        enter,
        invalidate: () => changes.publishLatest(undefined),
        state(state: MatchmakingSnapshot['state']) {
            api.read.mockImplementation(async ({ session }) => ({ scope, principalId: session.clientId, observedAtEpochMs: 1000, state }));
        },
        login(next: AuthSession | undefined) {
            session = next;
            auth.publishLatest({ authenticated: next !== undefined, reason: next ? 'login' : 'logout', session: next });
        },
        active(next: boolean) {
            active = next;
            activity.publishLatest();
        }
    };
}

describe('matchmaking browser recovery and consent', () => {
    it('starts an ordinary party search unless the leader explicitly asks for another party', async () => {
        const test = browser();
        const party = { ref: { ...scope, partyId: 'party' }, rosterRevision: 7 };
        await test.owner.start();
        await test.owner.find(party);
        const ordinary = { action: 'start-party', searchId: expect.any(String), partyId: 'party', rosterRevision: 7 };
        expect(test.api.change).toHaveBeenCalledWith(expect.objectContaining({ request: ordinary }));
        await test.owner.find({ ...party, opponents: true });
        expect(test.api.change).toHaveBeenCalledWith(expect.objectContaining({ request: { ...ordinary, opponents: true } }));
    });

    it('rejects a party from a different workspace before dropping its scope from the command', async () => {
        const test = browser();
        await test.owner.start();
        await test.owner.find({ ref: { ...scope, workspaceId: 'elsewhere', partyId: 'party' }, rosterRevision: 7 });
        expect(test.api.change).not.toHaveBeenCalled();
        expect(test.owner.getState().error).toContain('workspace');
    });

    it('retries the same opponent request and explains a size refusal without falling back to ordinary seats', async () => {
        const test = browser();
        await test.owner.start();
        test.api.change.mockRejectedValueOnce(new Error('Lost response'));
        await test.owner.find({ ref: { ...scope, partyId: 'party' }, rosterRevision: 7, opponents: true });
        const first = test.api.change.mock.calls[0]![0];
        test.api.change.mockImplementationOnce(async ({ scope, session, requestId, request }) => ({
            scope,
            principalId: session.clientId,
            requestId,
            status: 'refused',
            searchId: request.searchId,
            code: 'opponents-unavailable'
        }));
        await test.owner.retry();
        expect(test.api.change.mock.calls[1]?.[0]).toMatchObject({ requestId: first.requestId, request: first.request });
        expect(test.owner.getState()).toMatchObject({ retryPending: false, error: expect.stringContaining('party size') });
        expect(test.api.change).toHaveBeenCalledTimes(2);
    });

    it('recovers confirmation, binds commands to the recovered search, and enters only a committed destination', async () => {
        const test = browser();
        test.state(confirming);
        await test.owner.start();
        await test.owner.enter();
        expect(test.enter).not.toHaveBeenCalled();
        await test.owner.confirm();
        expect(test.api.change).toHaveBeenCalledWith(expect.objectContaining({ request: { action: 'confirm', searchId: 'alice-search' } }));
        test.state(matched);
        await test.owner.refresh();
        expect(test.owner.getState().view?.state).toEqual(matched);
        await test.owner.enter();
        expect(test.enter).toHaveBeenCalledWith({ intent: 'join', roomRef: matched.roomRef, joinCode: null, participation: 'player' });
    });

    it('accepts a definitive party refusal without inventing a retryable search', async () => {
        const test = browser();
        await test.owner.start();
        test.api.change.mockImplementationOnce(async ({ scope, session, requestId }) => ({
            scope,
            principalId: session.clientId,
            requestId,
            status: 'refused',
            searchId: null,
            code: 'party-required'
        }));
        await test.owner.find();
        expect(test.owner.getState()).toMatchObject({ retryPending: false, error: 'Search with your party, or leave it to search alone.' });
    });

    it('keeps the exact command after an ambiguous response and blocks a replacement search until retry resolves', async () => {
        const test = browser();
        await test.owner.start();
        test.api.change.mockRejectedValueOnce(new Error('Response lost'));
        await test.owner.find();
        const first = test.api.change.mock.calls[0]![0];
        expect(test.owner.getState()).toMatchObject({ retryPending: true, busy: false, error: 'Response lost' });
        await test.owner.find();
        await test.owner.cancel();
        expect(test.api.change).toHaveBeenCalledTimes(1);
        await test.owner.retry();
        expect(test.api.change.mock.calls[1]?.[0]).toMatchObject({
            requestId: first.requestId,
            request: first.request,
            scope: first.scope,
            session: first.session
        });
        expect(test.owner.getState()).toMatchObject({ retryPending: false, busy: false, error: null });
    });

    it('never requeues a timed-out cohort and uses a new identity only after an explicit new search', async () => {
        vi.useFakeTimers();
        const test = browser();
        test.state(confirming);
        await test.owner.start();
        await test.owner.cancel();
        expect(test.api.change).toHaveBeenCalledWith(expect.objectContaining({ request: { action: 'cancel', searchId: 'alice-search' } }));
        test.state({ status: 'ended', searchId: 'alice-search', reason: 'confirmation-timeout' });
        test.invalidate();
        await vi.advanceTimersByTimeAsync(0);
        expect(test.owner.getState().view?.state).toMatchObject({ status: 'ended', reason: 'confirmation-timeout' });
        expect(test.api.change).toHaveBeenCalledTimes(1);
        await test.owner.find();
        expect(test.api.change.mock.calls[1]?.[0].request.action).toBe('start');
        expect(test.api.change.mock.calls[1]?.[0].request.searchId).not.toBe('alice-search');
    });

    it('discards late reads after login replacement and clears pending consent on logout', async () => {
        const test = browser();
        const late = Promise.withResolvers<MatchmakingSnapshot>();
        const started = Promise.withResolvers<void>();
        test.api.read.mockImplementationOnce(() => {
            started.resolve();
            return late.promise;
        });
        const start = test.owner.start();
        await started.promise;
        test.login({ ...alice, clientId: 'bob', sessionId: 'bob-session' });
        await test.owner.refresh();
        late.resolve({ scope, principalId: 'alice', observedAtEpochMs: 1000, state: confirming });
        await start;
        expect(test.owner.getState().view?.principalId).toBe('bob');
        test.api.change.mockRejectedValueOnce(new Error('Lost'));
        await test.owner.find();
        test.login(undefined);
        expect(test.owner.getState()).toEqual({ view: null, busy: false, retryPending: false, error: null });
    });

    it('rejects another scope or account and prevents stale entry after a failed fresh read', async () => {
        const test = browser();
        test.state(matched);
        await test.owner.start();
        test.api.read.mockResolvedValueOnce({
            scope: { ...scope, applicationId: 'other' },
            principalId: 'alice',
            observedAtEpochMs: 1,
            state: { status: 'idle' }
        });
        await test.owner.refresh();
        expect(test.owner.getState().view).toBeNull();
        expect(test.owner.getState().error).toContain('scope');
        await test.owner.refresh();
        test.api.read.mockRejectedValueOnce(new Error('Offline'));
        await test.owner.enter();
        expect(test.enter).not.toHaveBeenCalled();
        expect(test.owner.getState().error).toBe('Offline');
    });

    it('recovers a missed offer on cached-page restoration and leaves a stopped view cleared', async () => {
        vi.useFakeTimers();
        const page = new EventTarget();
        vi.stubGlobal('window', page);
        vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
        vi.stubGlobal('navigator', { onLine: true });
        const test = browser(new BrowserActivity());
        try {
            await test.owner.start();
            test.state(confirming);
            const show = (persisted: boolean) => page.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
            show(false);
            await vi.advanceTimersByTimeAsync(0);
            expect(test.owner.getState().view?.state).toEqual({ status: 'idle' });
            show(true);
            await vi.advanceTimersByTimeAsync(0);
            expect(test.owner.getState().view?.state).toEqual(confirming);
            test.owner.stop();
            show(true);
            await vi.advanceTimersByTimeAsync(0);
            expect(test.owner.getState().view).toBeNull();
        }
        finally {
            test.owner.stop();
            vi.unstubAllGlobals();
        }
    });

    it('ignores background invalidations, refreshes on return and stops without cancelling the durable search', async () => {
        vi.useFakeTimers();
        const test = browser();
        test.state({ status: 'searching', searchId: 'alice-search', expiresAtEpochMs: 120000 });
        await test.owner.start();
        test.active(false);
        test.invalidate();
        await vi.advanceTimersByTimeAsync(3000);
        expect(test.api.read).toHaveBeenCalledTimes(1);
        test.active(true);
        await test.owner.refresh();
        expect(test.api.read).toHaveBeenCalledTimes(2);
        test.owner.stop();
        await vi.advanceTimersByTimeAsync(3000);
        expect(test.api.read).toHaveBeenCalledTimes(2);
        expect(test.api.change).not.toHaveBeenCalled();
    });
});

it('does not read while idle and refreshes after a server invalidation', async () => {
    vi.useFakeTimers();
    const test = browser();
    await test.owner.start();
    await vi.advanceTimersByTimeAsync(30000);
    expect(test.api.read).toHaveBeenCalledTimes(1);
    test.state(confirming);
    test.invalidate();
    await vi.advanceTimersByTimeAsync(0);
    expect(test.owner.getState().view?.state).toEqual(confirming);
    expect(test.api.read).toHaveBeenCalledTimes(2);
});
