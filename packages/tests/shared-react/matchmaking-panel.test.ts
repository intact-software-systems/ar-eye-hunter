// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { MatchmakingPanel, type MatchmakingPanelProps } from '@shared-react/matchmaking-panel.tsx';
import type { PartyRosterView } from '@shared/api/parties/party-view.ts';

const scope = { applicationId: 'game', workspaceId: 'default' };
const party: PartyRosterView = {
    ref: { ...scope, partyId: 'pair' },
    rosterRevision: 4,
    leaderPrincipalId: 'alice',
    members: ['alice', 'bob'].map((principalId) => ({
        principalId,
        displayName: principalId,
        joinedAtEpochMs: 1,
        presence: 'present'
    })),
    invitations: []
};

it('offers an equal opponent only by opt-in and only lets a present party leader request it', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const find = vi.fn<MatchmakingPanelProps['owner']['find']>();
    const render = (props: MatchmakingPanelProps) => act(async () => root.render(createElement(MatchmakingPanel, props)));
    const button = (name: string) => Array.from(container.querySelectorAll('button')).find((item) => item.textContent === name);
    try {
        const props = createProps(find, party);
        await render(props);
        expect(button('Find another party')).toBeUndefined();
        await render({ ...props, offerOpponents: true });
        button('Find another party')!.click();
        expect(find).toHaveBeenCalledWith({ ref: party.ref, rosterRevision: 4, opponents: true });
        find.mockClear();
        button('Find a game with party')!.click();
        expect(find).toHaveBeenCalledWith(party);

        await render({ ...createProps(find, { ...party, leaderPrincipalId: 'bob' }), offerOpponents: true });
        expect(button('Find another party')?.disabled).toBe(true);
        const away = { ...party.members[1]!, presence: 'away' as const };
        await render({ ...createProps(find, { ...party, members: [party.members[0]!, away] }), offerOpponents: true });
        expect(button('Find another party')?.disabled).toBe(true);
        await render({ ...createProps(find, null), offerOpponents: true });
        expect(button('Find another party')).toBeUndefined();
    }
    finally {
        await act(async () => root.unmount());
        vi.unstubAllGlobals();
    }
});

it('shows the assigned sides before asking a player to confirm', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const props = createProps(vi.fn(), party);
    const owner = props.owner;
    const initial = owner.getState();
    owner.getState = () => ({
        ...initial,
        view: {
            scope,
            principalId: 'alice',
            observedAtEpochMs: 1000,
            state: {
                status: 'confirming',
                searchId: 'pair',
                expiresAtEpochMs: 31000,
                leaderPrincipalId: 'alice',
                players: ['alice', 'bob', 'carol', 'dan'].map((principalId, index) => ({
                    principalId,
                    matchSide: index < 2 ? 'b' : 'a',
                    confirmed: false
                }))
            }
        }
    });
    try {
        await act(async () => root.render(createElement(MatchmakingPanel, props)));
        const entries = Array.from(container.querySelectorAll('li'), (item) => item.textContent);
        for (const player of ['You', 'bob']) {
            expect(entries.find((row) => row?.includes(player))).toContain('Team B');
        }
        for (const player of ['carol', 'dan']) {
            expect(entries.find((row) => row?.includes(player))).toContain('Team A');
        }
    }
    finally {
        await act(async () => root.unmount());
        vi.unstubAllGlobals();
    }
});

function createProps(find: MatchmakingPanelProps['owner']['find'], roster: PartyRosterView | null): MatchmakingPanelProps {
    const observed = { scope, principalId: 'alice', observedAtEpochMs: 2 };
    const idle = { busy: false, retryPending: false, error: null };
    return {
        findLabel: 'Find a game',
        party: {
            getState: () => ({ ...idle, view: { ...observed, party: roster, maxMembers: 4, invitations: [] } }),
            onChange(listener) {
                listener(this.getState());
                return () => undefined;
            }
        },
        owner: {
            getState: () => ({ ...idle, view: { ...observed, state: { status: 'idle' } } }),
            onChange: () => () => undefined,
            start: async () => undefined,
            stop: () => undefined,
            find,
            cancel: vi.fn(),
            enter: vi.fn(),
            refresh: vi.fn(),
            retry: vi.fn(),
            confirm: vi.fn()
        }
    };
}
