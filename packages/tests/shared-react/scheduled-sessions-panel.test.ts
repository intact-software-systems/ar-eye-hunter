// @vitest-environment happy-dom
import { ScheduledSessionsPanel, type ScheduledSessionsPanelProps } from '@shared-react/scheduled-sessions-panel.tsx';
import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

it('renders explicit reservation and lobby controls from the current account preview', async () => {
    const schedule = { liveStandby: true as const, revision: 1, startsAtEpochMs: 3_600_000, cancelledAtEpochMs: null };
    const state = {
        sessions: [],
        sessionsRead: true,
        hasMore: false,
        busy: false,
        retryPending: false,
        error: null,
        selected: {
            roomRef: { applicationId: 'game', workspaceId: 'default', groupId: 'friday' },
            displayName: 'Friday',
            schedule,
            timing: toGroupSessionTiming(schedule, 1_000),
            serverNowEpochMs: 1_000,
            maxPlayers: 4,
            availableSeats: 3,
            participation: 'none' as const,
            isOrganizer: false,
            canReserve: true,
            canEnter: false,
            admissionDenial: null
        }
    };
    const owner: ScheduledSessionsPanelProps['owner'] = {
        getState: () => state,
        onChange: () => () => {},
        start: vi.fn(async () => {}),
        stop: vi.fn(),
        refresh: vi.fn(async () => {}),
        loadMore: vi.fn(async () => {}),
        select: vi.fn(async () => {}),
        create: vi.fn(async () => {}),
        act: vi.fn(async () => {}),
        setAlerts: vi.fn(),
        retry: vi.fn(async () => {}),
        enterLobby: vi.fn(async () => {})
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ScheduledSessionsPanel, { owner, connected: true, defaultName: 'Arena session', maxPlayers: 4 })));
        const reserve = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Reserve a seat');
        const enter = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Enter lobby');
        expect(reserve?.disabled).toBe(false);
        expect(enter?.disabled).toBe(true);
        await act(async () => reserve?.click());
        expect(owner.act).toHaveBeenCalledWith('reserve');
        expect(owner.enterLobby).not.toHaveBeenCalled();
        expect(container.querySelector<HTMLInputElement>('input[aria-label="Session share link"]')?.value).toContain('#rallar-session?');
        expect(container.textContent).toContain('Live standby is available when the lobby opens.');
        expect(container.textContent).toContain('Lobby opens');
        expect(container.textContent).toContain('Time zone');
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it.each(
    [
        ['none', 'Join waitlist', 'wait'],
        ['offered', 'Accept seat offer', 'accept-offer'],
        ['needs-confirmation', 'Confirm new time', 'reconfirm']
    ] as const
)('lets a player act on the current %s booking', async (participation, label, action) => {
    const schedule = { revision: 3, startsAtEpochMs: 3_600_000, cancelledAtEpochMs: null };
    const state = {
        sessions: [],
        sessionsRead: true,
        hasMore: false,
        busy: false,
        retryPending: false,
        error: null,
        selected: {
            roomRef: { applicationId: 'club', workspaceId: 'public', groupId: 'saturday' },
            displayName: 'Saturday',
            schedule,
            timing: toGroupSessionTiming(schedule, 1_000),
            serverNowEpochMs: 1_000,
            maxPlayers: 2,
            availableSeats: 0,
            participation,
            isOrganizer: false,
            canReserve: false,
            canEnter: false,
            admissionDenial: participation === 'none' ? 'group-full' as const : null,
            ...(participation === 'offered' && { offer: { revision: 2, expiresAtEpochMs: 20_000 } })
        }
    };
    const owner: ScheduledSessionsPanelProps['owner'] = {
        getState: () => state,
        onChange: () => () => {},
        start: vi.fn(),
        stop: vi.fn(),
        refresh: vi.fn(),
        loadMore: vi.fn(),
        select: vi.fn(),
        create: vi.fn(),
        act: vi.fn(),
        setAlerts: vi.fn(),
        retry: vi.fn(),
        enterLobby: vi.fn()
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ScheduledSessionsPanel, { owner, connected: true, defaultName: 'Session', maxPlayers: 4 })));
        const button = [...container.querySelectorAll('button')].find((control) => control.textContent === label);
        expect(button?.disabled).toBe(false);
        await act(async () => button?.click());
        expect(owner.act).toHaveBeenCalledWith(action);
    }
    finally {
        await act(async () => root.unmount());
    }
});

it('shows the affected prior seat before accepting a live offer and leaves entry as a separate action', async () => {
    const { ScheduledBookingActions } = await import('@shared-react/scheduled-booking-actions.tsx');
    const roomRef = { applicationId: 'game', workspaceId: 'default', groupId: 'friday' };
    const schedule = { revision: 1, startsAtEpochMs: 3_600_000, cancelledAtEpochMs: null };
    const session = {
        roomRef,
        displayName: 'Friday',
        schedule,
        timing: toGroupSessionTiming(schedule, 3_500_000),
        serverNowEpochMs: 3_500_000,
        maxPlayers: 2,
        availableSeats: 0,
        previousSeatRoom: { ...roomRef, groupId: 'Thursday' },
        standbyOpen: true,
        participation: 'standby-offered' as const,
        offer: { revision: 3, expiresAtEpochMs: 3_550_000 },
        isOrganizer: false,
        canReserve: false,
        canEnter: false,
        admissionDenial: null
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    const decide = vi.fn();
    try {
        await act(async () => root.render(createElement(ScheduledBookingActions, { session, decide, busy: false, setAlerts: vi.fn() })));
        expect(container.textContent).toContain('Accepting releases your seat in Thursday.');
        const accept = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Accept seat');
        expect(accept?.disabled).toBe(false);
        await act(async () => accept?.click());
        expect(decide).toHaveBeenCalledWith('accept-standby');
    }
    finally {
        await act(async () => root.unmount());
    }
});

it('limits host attendance to the current room and makes it read-only during clock recovery', async () => {
    const schedule = { liveStandby: true as const, revision: 1, startsAtEpochMs: 3_600_000, cancelledAtEpochMs: null };
    const nextExpiry = 3_660_000;
    const selected = {
        roomRef: { applicationId: 'club', workspaceId: 'public', groupId: 'saturday' },
        displayName: 'Saturday',
        schedule,
        timing: toGroupSessionTiming(schedule, schedule.startsAtEpochMs),
        serverNowEpochMs: schedule.startsAtEpochMs,
        maxPlayers: 5,
        availableSeats: 0,
        participation: 'admitted' as const,
        isOrganizer: false,
        standbyOpen: true,
        canReserve: false,
        canEnter: true,
        admissionDenial: null
    };
    const state = {
        sessions: [],
        sessionsRead: true,
        hasMore: false,
        busy: false,
        retryPending: false,
        error: null,
        selected: { ...selected, attendance: { checkedIn: 2, awaitingEntry: 1, offered: 2, waiting: 4, nextDeadlineEpochMs: nextExpiry } }
    };
    const notify: { listener?: Parameters<ScheduledSessionsPanelProps['owner']['onChange']>[0]; } = {};
    const owner: ScheduledSessionsPanelProps['owner'] = {
        getState: () => state,
        onChange: (listener) => {
            notify.listener = listener;
            return () => {};
        },
        start: vi.fn(),
        stop: vi.fn(),
        refresh: vi.fn(),
        loadMore: vi.fn(),
        select: vi.fn(),
        create: vi.fn(),
        act: vi.fn(),
        setAlerts: vi.fn(),
        retry: vi.fn(),
        enterLobby: vi.fn()
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ScheduledSessionsPanel, { owner, connected: true, defaultName: 'Session', maxPlayers: 5 })));
        const attendance = container.querySelector('[aria-label="Live attendance"]');
        expect(attendance?.textContent).toContain('Checked in2');
        expect(attendance?.textContent).toContain('Awaiting entry1');
        expect(attendance?.textContent).toContain('Outstanding offers2');
        expect(attendance?.textContent).toContain('Waiting4');
        expect(attendance?.querySelector('time')?.dateTime).toBe(new Date(nextExpiry).toISOString());
        const start = attendance?.querySelector('button');
        expect(start?.disabled).toBe(false);
        await act(async () => start?.click());
        expect(owner.act).toHaveBeenCalledWith('start-session');
        await act(async () => notify.listener?.({ ...state, selected }));
        expect(container.querySelector('[aria-label="Live attendance"]')).toBeNull();

        const expired = { ...selected, attendance: { ...state.selected.attendance, offered: 0, nextDeadlineEpochMs: null } };
        const other = { ...state.selected, roomRef: { ...selected.roomRef, groupId: 'another' } };
        const reconnecting = {
            ...state,
            selected: null,
            sessions: [other, expired],
            reconnectingRoom: selected.roomRef,
            error: 'Your connection is too slow to play. Try again.'
        };
        await act(async () => notify.listener?.(reconnecting));
        const totals = container.querySelectorAll('[aria-label="Live attendance"]');
        expect([...totals].map((panel) => panel.textContent)).toEqual([expect.stringContaining('Outstanding offers0')]);
        expect(totals[0]?.querySelector('time, button')).toBeNull();
        expect(container.querySelector('[aria-label="Session details"]')).toBeNull();
        expect(container.querySelector('[role="alert"]')?.textContent).toBe(reconnecting.error);
        await act(async () => notify.listener?.({ ...reconnecting, sessions: [other, selected] }));
        expect(container.querySelector('[aria-label="Live attendance"]')).toBeNull();
    }
    finally {
        await act(async () => root.unmount());
    }
});

it('prompts a waiter from the sessions list without changing their selected room', async () => {
    const room = { applicationId: 'club', workspaceId: 'public', groupId: 'court' };
    const schedule = { revision: 1, startsAtEpochMs: 3_600_000, cancelledAtEpochMs: null };
    const session = {
        roomRef: room,
        displayName: 'Court A',
        schedule,
        timing: toGroupSessionTiming(schedule, 3_500_000),
        serverNowEpochMs: 3_500_000,
        maxPlayers: 2,
        availableSeats: 0,
        standbyOpen: true,
        participation: 'waiting' as const,
        canReserve: false,
        canEnter: false,
        isOrganizer: false,
        admissionDenial: null
    };
    const other = { ...session, displayName: 'Court B', roomRef: { ...room, groupId: 'court-b' } };
    let activeRoom = other.roomRef;
    let state = { sessions: [session], sessionsRead: true, selected: other, hasMore: false, busy: false, retryPending: false, error: null };
    let update: (next: typeof state) => void = () => {};
    const owner: ScheduledSessionsPanelProps['owner'] = {
        getState: () => state,
        onChange: (listener) => {
            update = listener;
            return () => {};
        },
        start: vi.fn(),
        stop: vi.fn(),
        refresh: vi.fn(),
        loadMore: vi.fn(),
        select: async () => {
            state = { ...state, selected: session };
            update(state);
        },
        create: vi.fn(),
        act: vi.fn(),
        setAlerts: vi.fn(),
        retry: vi.fn(),
        enterLobby: async () => {
            activeRoom = session.roomRef;
        }
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ScheduledSessionsPanel, { owner, connected: true, defaultName: 'Session', maxPlayers: 4 })));
        const button = [...container.querySelectorAll('button')].find((item) => item.textContent === 'Confirm standby for Court A');
        expect(button?.disabled).toBe(false);
        await act(async () => button?.click());
        expect(owner.act).toHaveBeenCalledWith('confirm-standby', null, session);
        expect(container.querySelector('[aria-label="Session details"] h4')?.textContent).toBe('Court B');
        expect(activeRoom).toEqual(other.roomRef);
    }
    finally {
        await act(async () => root.unmount());
    }
});

it.each([
    ['without a connection', false, {}, []],
    ['while the list is being read', true, {}, ['Loading scheduled sessions…']],
    ['after a failed read', true, { error: 'Failed to fetch' }, ['Failed to fetch']],
    ['once an empty list was read', true, { sessionsRead: true }, ['No scheduled sessions saved for this account.']],
    ['once an empty page with more behind it was read', true, { sessionsRead: true, hasMore: true }, []]
])('says what it knows of the saved sessions %s', async (_name, connected, read, told) => {
    const state = { sessions: [], sessionsRead: false, selected: null, hasMore: false, busy: false, retryPending: false, error: null, ...read };
    const owner: ScheduledSessionsPanelProps['owner'] = {
        getState: () => state,
        onChange: () => () => {},
        start: vi.fn(),
        stop: vi.fn(),
        refresh: vi.fn(),
        loadMore: vi.fn(),
        select: vi.fn(),
        create: vi.fn(),
        act: vi.fn(),
        setAlerts: vi.fn(),
        retry: vi.fn(),
        enterLobby: vi.fn()
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ScheduledSessionsPanel, { owner, connected, defaultName: 'Session', maxPlayers: 4 })));
        const paragraphs = [...container.querySelectorAll('p[role], [aria-label="Your scheduled sessions"] p')].map((paragraph) => paragraph.textContent);
        expect(paragraphs).toEqual(told);
    }
    finally {
        await act(async () => root.unmount());
    }
});
