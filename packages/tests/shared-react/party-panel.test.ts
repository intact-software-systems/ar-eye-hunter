// @vitest-environment happy-dom
import { PartyPanel, type PartyPanelProps } from '@shared-react/party-panel.tsx';
import type { FriendsView } from '@shared/api/friends/friends-view.ts';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const ADD_FRIENDS = 'Add friends in Friends and invitations to invite them.';
const NO_FRIENDS: FriendsView = { principalId: 'alice', observedAtEpochMs: 1_000, shareOnline: true, contacts: [], invitations: [] };

it.each([
    ['does not say so while the friends are unread', null, false],
    ['says so once an empty list was read', NO_FRIENDS, true]
])('a leader without friends to invite: %s', async (_name, friendsView, told) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(PartyPanel, createLeaderProps(friendsView))));
        expect(container.textContent).toContain('1 of 4 seats');
        expect(container.textContent?.includes(ADD_FRIENDS)).toBe(told);
    }
    finally {
        await act(async () => root.unmount());
        vi.unstubAllGlobals();
    }
});

function createLeaderProps(friendsView: FriendsView | null): PartyPanelProps {
    const scope = { applicationId: 'game', workspaceId: 'default' };
    const party = {
        ref: { ...scope, partyId: 'party' },
        rosterRevision: 1,
        leaderPrincipalId: 'alice',
        members: [{ principalId: 'alice', joinedAtEpochMs: 1, displayName: 'Alice', presence: 'present' as const }],
        invitations: []
    };
    const partyState = {
        view: { scope, principalId: 'alice', observedAtEpochMs: 1_000, maxMembers: 4, party, invitations: [] },
        busy: false,
        retryPending: false,
        error: null
    };
    const friendsState = { view: friendsView, busy: false, retryPending: false, error: null };
    return {
        owner: {
            getState: () => partyState,
            onChange: () => () => {},
            start: vi.fn(),
            stop: vi.fn(),
            refresh: vi.fn(),
            retry: vi.fn(),
            create: vi.fn(),
            invite: vi.fn(),
            changeRoster: vi.fn(),
            respond: vi.fn()
        },
        friends: { getState: () => friendsState, onChange: () => () => {} }
    };
}
