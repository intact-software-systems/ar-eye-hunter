// @vitest-environment happy-dom
import { expect, it } from 'vitest';

import type { FriendsView } from '@shared/api/friends/friends-view.ts';

import { renderFriends } from '../../../apps/grumpy-town/src/online/online-panels.ts';
import type { OnlineSession } from '../../../apps/grumpy-town/src/online/online-session.ts';

const NO_FRIENDS: FriendsView = { observedAtEpochMs: 1, principalId: 'anna', shareOnline: false, contacts: [], invitations: [] };

function readFriendList(view: FriendsView | null, error: string | null): string {
    const root = document.createElement('section');
    const state: Pick<OnlineSession.State, 'friends' | 'rooms'> = {
        friends: { view, error, busy: false, retryPending: false },
        rooms: { rooms: [], shownRoom: undefined, members: [] }
    };
    renderFriends(root, state);
    return [...root.querySelectorAll('#friend-results > :is(p, ul)')].map((part) => part.textContent).join('');
}

it.each([
    { list: 'is not read yet', view: null, error: null, text: 'Loading friends…' },
    { list: 'could not be read', view: null, error: 'Failed to fetch', text: 'Failed to fetch' },
    { list: 'is read and empty', view: NO_FRIENDS, error: null, text: 'No friends yet.' },
    { list: 'was read and could not be read again', view: NO_FRIENDS, error: 'Failed to fetch', text: 'Failed to fetchNo friends yet.' }
])('says "$text" when the list of friends $list', ({ view, error, text }) => {
    expect(readFriendList(view, error)).toBe(text);
});
