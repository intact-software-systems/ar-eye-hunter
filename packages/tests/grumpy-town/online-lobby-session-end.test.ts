// @vitest-environment happy-dom

import { expect, it, onTestFinished, vi } from 'vitest';

import { OnlineLobby } from '../../../apps/grumpy-town/src/online/online-lobby.ts';
import type { OnlineSession } from '../../../apps/grumpy-town/src/online/online-session.ts';

const SESSION_ENDED = 'Your session has ended. Sign in to continue.';
const lobby = vi.hoisted((): { state: OnlineSession.State | undefined; render: () => void; } => ({
    state: undefined,
    render: () => {}
}));

/** The account's session, whose state the test sets as the browser SDK's owners would. */
vi.mock('../../../apps/grumpy-town/src/online/online-session.ts', () => ({
    OnlineSession: class {
        getState = () => lobby.state;
        onChange(listener: () => void): () => void {
            lobby.render = listener;
            listener();
            return () => {};
        }
        async start(): Promise<void> {}
        async stop(): Promise<void> {}
    }
}));

function lobbyState(username: string | undefined, resourceError: string | null): OnlineSession.State {
    const resource = { view: null, busy: false, retryPending: false, error: resourceError };
    return {
        username,
        ownsTown: false,
        invitation: null,
        connected: true,
        connection: { kind: 'steady' },
        busy: false,
        error: '',
        rooms: { rooms: [], shownRoom: undefined, members: [] },
        entry: { destination: null, status: 'idle', failure: null, principalId: null },
        matchmaking: resource,
        friends: resource
    };
}

it('says beside the sign-in form that the session has ended, and shows a panel error in its panel only', () => {
    const root = document.createElement('div');
    const show = (state: OnlineSession.State) => {
        lobby.state = state;
        lobby.render();
    };
    const readAlert = () => root.querySelector('#online-error')?.textContent;
    lobby.state = lobbyState('anna', 'Search failed');
    const page = new OnlineLobby(root, () => {});
    onTestFinished(() => page.stop());
    expect(readAlert()).toBe('');

    show(lobbyState(undefined, SESSION_ENDED));
    expect(root.querySelector('#sign-in')).not.toBeNull();
    expect(readAlert()).toBe(SESSION_ENDED);

    // A failed entry belonged to the session that ended.
    const failure = { kind: 'denied', message: 'Room entry was denied.', admittedRoom: null, cause: null } as const;
    const entry = { destination: null, status: 'failed', failure, principalId: 'anna' } as const;
    show({ ...lobbyState(undefined, SESSION_ENDED), entry });
    expect(readAlert()).toBe(SESSION_ENDED);

    show(lobbyState(undefined, null));
    expect(readAlert()).toBe('');
});
