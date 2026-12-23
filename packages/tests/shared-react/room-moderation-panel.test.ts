// @vitest-environment happy-dom
import { RoomModerationPanel } from '@shared-react/room-moderation-panel.tsx';
import type { RoomModerationPanelProps } from '@shared-react/room-moderation-panel.tsx';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import { toRallarRoomState } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import type { RoomAccessObservation } from '@shared-web/browser/state-read/watch-room-access.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import { createRevokedGroupMember } from '../shared-web/create-revoked-group-member.ts';

it('subscribes safely before room repositories are initialized', async () => {
    const fixture = createModerationFixture();
    fixture.props.rooms.onChange = () => () => undefined;
    const view = await renderModeration(fixture.props);
    try {
        expect(view.container.querySelectorAll('button')).toHaveLength(0);
    }
    finally {
        await view.close();
    }
});

it('requires confirmation and reports a ban only after the server accepts it', async () => {
    const fixture = createModerationFixture();
    const response = Promise.withResolvers<GroupSnapshot>();
    fixture.props.rooms.banMember = async () => response.promise;
    const view = await renderModeration(fixture.props);
    try {
        await click(view.container, 'Ban guest');
        expect(view.container.textContent).toContain('Confirm ban');
        expect(view.container.textContent).not.toContain('guest was banned');
        await click(view.container, 'Confirm ban');
        expect(button(view.container, 'Confirm ban').disabled).toBe(true);
        await act(async () => response.resolve(fixture.snapshot));
        expect(view.container.textContent).toContain('guest was banned');
    }
    finally {
        await view.close();
    }
});

it('hides moderation from regular players and never offers self or owner removal', async () => {
    const fixture = createModerationFixture();
    const view = await renderModeration(fixture.props);
    try {
        expect([...view.container.querySelectorAll('button')].map((entry) => entry.textContent)).toEqual(['Remove guest', 'Ban guest']);
        await act(async () =>
            view.root.render(createElement(RoomModerationPanel, {
                ...fixture.props,
                session: { ...fixture.props.session, clientId: 'guest', sessionId: 'guest-session' }
            }))
        );
        expect(view.container.querySelectorAll('button')).toHaveLength(0);
    }
    finally {
        await view.close();
    }
});

it('allows an administrator to moderate spectators but not other administrators or owners', async () => {
    const fixture = createModerationFixture();
    fixture.publish({
        ...fixture.snapshot,
        members: [
            { ...fixture.snapshot.members[0], role: 'admin' },
            { ...fixture.snapshot.members[1], role: 'spectator' },
            { ...fixture.snapshot.members[1], principalId: 'other-admin', role: 'admin' },
            { ...fixture.snapshot.members[1], principalId: 'owner', role: 'owner' }
        ]
    });
    const view = await renderModeration(fixture.props);
    try {
        expect([...view.container.querySelectorAll('button')].map((entry) => entry.textContent)).toEqual(['Remove guest', 'Ban guest']);
    }
    finally {
        await view.close();
    }
});

it('retains a failed confirmation for an explicit retry without reporting success', async () => {
    const fixture = createModerationFixture();
    fixture.props.rooms.banMember = vi.fn().mockRejectedValueOnce(new Error('Admission changed')).mockResolvedValue(fixture.snapshot);
    const view = await renderModeration(fixture.props);
    try {
        await click(view.container, 'Ban guest');
        await click(view.container, 'Confirm ban');
        expect(view.container.textContent).toContain('Admission changed');
        expect(view.container.textContent).not.toContain('was banned');
        await click(view.container, 'Confirm ban');
        expect(view.container.textContent).toContain('guest was banned');
        expect(view.container.textContent).not.toContain('Admission changed');
    }
    finally {
        await view.close();
    }
});

it('discards an old confirmation and delayed outcome when the selected room changes', async () => {
    const fixture = createModerationFixture();
    const response = Promise.withResolvers<GroupSnapshot>();
    fixture.props.rooms.banMember = async () => response.promise;
    const view = await renderModeration(fixture.props);
    try {
        await click(view.container, 'Ban guest');
        await click(view.container, 'Confirm ban');
        const next = { ...fixture.snapshot, group: { ...fixture.snapshot.group, groupId: 'other-room' } };
        await act(async () => fixture.publish(next));
        await act(async () => response.resolve(fixture.snapshot));
        expect(view.container.textContent).not.toContain('was banned');
        expect(view.container.textContent).not.toContain('Confirm ban');
    }
    finally {
        await view.close();
    }
});

it.each(['banned', 'removed'] as const)('shows a pushed %s denial while the selected room is idle', async (reason) => {
    vi.useFakeTimers();
    const fixture = createModerationFixture();
    const view = await renderModeration(fixture.props);
    try {
        await act(async () => vi.advanceTimersByTimeAsync(15_000));
        await act(async () => fixture.access({ status: 'denied', reason }));
        expect(view.container.textContent).toContain(`You were ${reason}`);
    }
    finally {
        await view.close();
        vi.useRealTimers();
    }
});

it('recovers the reason when collection repair drops the room before the access notice arrives', async () => {
    const fixture = createModerationFixture();
    const view = await renderModeration(fixture.props);
    try {
        await act(async () => fixture.clearSelection());
        await act(async () => fixture.access({ status: 'stale' }));
        expect(view.container.textContent).not.toContain('You were');
        await act(async () => fixture.access({ status: 'denied', reason: 'removed' }));
        expect(view.container.textContent).toContain('You were removed');
        expect(fixture.watching()).toBe(false);
    }
    finally {
        await view.close();
    }
});

it('keeps the pending authoritative denial when cache eviction clears the selection first', async () => {
    const fixture = createModerationFixture();
    const view = await renderModeration(fixture.props);
    try {
        await act(async () => fixture.access({ status: 'current' }));
        await act(async () => fixture.access({ status: 'stale' }));
        const inFlight = fixture.lastWatch();
        await act(async () => fixture.clearSelection());
        await act(async () => inFlight?.({ status: 'denied', reason: 'banned' }));
        expect(view.container.textContent).toContain('You were banned');
        expect(fixture.watching()).toBe(false);
    }
    finally {
        await view.close();
    }
});

it('ignores a departed-room result after switching rooms and cancels observation on unmount', async () => {
    const fixture = createModerationFixture();
    const view = await renderModeration(fixture.props);
    const old = fixture.lastWatch();
    try {
        await act(async () => fixture.publish({ ...fixture.snapshot, group: { ...fixture.snapshot.group, groupId: 'next-room' } }));
        await act(async () => old?.({ status: 'denied', reason: 'banned' }));
        expect(view.container.textContent).not.toContain('You were');
    }
    finally {
        await view.close();
    }
    expect(fixture.watching()).toBe(false);
});

it.each(['banned', 'removed'] as const)('explains an authoritative %s roster update when the selection clears', async (status) => {
    const fixture = createModerationFixture();
    const view = await renderModeration(fixture.props);
    try {
        await act(async () =>
            fixture.publish({
                ...fixture.snapshot,
                members: fixture.snapshot.members.map((member) => member.principalId === 'host' ? createRevokedGroupMember(member, status) : member),
                activeSessions: []
            }, false)
        );
        expect(view.container.textContent).toContain(`You were ${status}`);
    }
    finally {
        await view.close();
    }
});

it.each(['read', 'roster'] as const)('preserves a newer admission when an obsolete %s reports revocation', async (delivery) => {
    const fixture = createModerationFixture();
    const joining = Promise.withResolvers<GroupSnapshot>();
    const entry = createRoomEntry(fixture.props, (room) => room.groupId === 'next-room' ? joining.promise : Promise.resolve(fixture.snapshot));
    entry.start();
    await entry.resume();
    const view = await renderModeration(fixture.props);
    try {
        expect(entry.getState().status).toBe('entered');
        if (delivery === 'read') {
            await act(async () => fixture.clearSelection());
            expect(entry.getState().status).toBe('idle');
        }
        const next = { ...fixture.snapshot, group: { ...fixture.snapshot.group, groupId: 'next-room' } };
        entry.enter({ intent: 'join', roomRef: next.group, joinCode: null, participation: 'player' });
        const admission = entry.resume();
        await act(async () => {
            if (delivery === 'read') {
                fixture.access({ status: 'denied', reason: 'banned' });
            }
            else {
                fixture.publish({
                    ...fixture.snapshot,
                    activeSessions: [],
                    members: fixture.snapshot.members.map((member) => createRevokedGroupMember(member, 'banned'))
                }, false);
            }
        });
        expect(entry.getState().status).toBe('joining');
        joining.resolve(next);
        await admission;
        expect(entry.getState()).toMatchObject({ status: 'entered', destination: { roomRef: { groupId: 'next-room' } } });
    }
    finally {
        entry.stop();
        await view.close();
    }
});

function createRoomEntry(props: RoomModerationPanelProps, join: (room: GroupRef) => Promise<GroupSnapshot>): RallarRoomEntry {
    const storage = new Map<string, string>();
    return new RallarRoomEntry({
        auth: { session: () => props.session, onChange: () => () => undefined },
        rooms: { onChange: props.rooms.onChange, join },
        storage: {
            getItem: (key) => storage.get(key) ?? null,
            setItem: (key, value) => {
                storage.set(key, value);
            },
            removeItem: (key) => {
                storage.delete(key);
            }
        },
        location: { read: () => 'https://game.example/', replace: () => undefined, onChange: () => () => undefined }
    }, { scope: { applicationId: 'game', workspaceId: 'default' } });
}

it('judges who is present by server time, and says so while the page holds none', async () => {
    const fixture = createModerationFixture();
    const view = await renderModeration(fixture.props);
    const renderAt = (serverEpochMs: number | undefined) =>
        act(async () =>
            view.root.render(createElement(RoomModerationPanel, {
                ...fixture.props,
                serverClock: { deadlineAfter: (durationMs) => serverEpochMs === undefined ? undefined : serverEpochMs + durationMs }
            }))
        );
    try {
        await renderAt(LEASES_END_AT_EPOCH_MS - 1);
        expect(memberRow(view.container)).toBe('guest · Present');
        await renderAt(undefined);
        expect(memberRow(view.container)).toBe('guest · Presence unknown');
        await renderAt(LEASES_END_AT_EPOCH_MS);
        expect(memberRow(view.container)).toBe('guest · Away');
    }
    finally {
        await view.close();
    }
});

function memberRow(container: HTMLElement): string | null | undefined {
    return container.querySelector('li span')?.textContent;
}

it('does not treat a failed access read as revocation', async () => {
    const fixture = createModerationFixture();
    const view = await renderModeration(fixture.props);
    try {
        await act(async () => fixture.access({ status: 'stale' }));
        expect(view.container.textContent).not.toContain('You were');
        expect(button(view.container, 'Ban guest').disabled).toBe(false);
    }
    finally {
        await view.close();
    }
});

/** The group fixture's session leases end at this server time, long before this device's clock. */
const LEASES_END_AT_EPOCH_MS = 60_000;

function createModerationFixture() {
    const snapshot = createGroupSnapshotFixture({ applicationId: 'game', workspaceId: 'default', groupId: 'room', sessionIds: ['host', 'guest'] });
    let state = toRallarRoomState({
        groupSnapshots: [snapshot],
        clientViews: [],
        sessionId: 'host',
        currentRoomRef: snapshot.group,
        currentRoom: snapshot
    });
    const notifications = new SynchronousNotifications<RallarRoomState>((error) => {
        throw error;
    });
    let accessListener: ((access: RoomAccessObservation) => void) | undefined;
    const props: RoomModerationPanelProps = {
        serverClock: { deadlineAfter: (durationMs) => durationMs },
        session: { clientId: 'host', sessionId: 'host', username: 'host', accessToken: 'test-token', expiresAtEpochMs: 4_000_000_000_000 },
        rooms: {
            watchAccess: (_room, listener, options) => {
                accessListener = listener;
                const stop = () => {
                    if (accessListener === listener) {
                        accessListener = undefined;
                    }
                };
                options?.signal?.addEventListener('abort', stop, { once: true });
                return stop;
            },
            onChange: (listener) => notifications.subscribeAndNotify(listener, state).unsubscribe,
            removeMember: async () => snapshot,
            banMember: async () => snapshot,
            unbanMember: async () => snapshot
        }
    };
    return {
        props,
        snapshot,
        watching: () => !!accessListener,
        lastWatch: () => accessListener,
        access: (access: RoomAccessObservation) => accessListener?.(access),
        clearSelection() {
            state = toRallarRoomState({ groupSnapshots: [], clientViews: [], sessionId: 'host' });
            notifications.publishLatest(state);
        },
        publish(next: GroupSnapshot, selected = true) {
            state = toRallarRoomState({
                groupSnapshots: [next],
                clientViews: [],
                sessionId: 'host',
                currentRoomRef: selected ? next.group : undefined,
                currentRoom: selected ? next : undefined
            });
            notifications.publishLatest(state);
        }
    };
}

async function renderModeration(props: RoomModerationPanelProps) {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(createElement(StrictMode, null, createElement(RoomModerationPanel, props))));
    return {
        container,
        root,
        async close() {
            await act(async () => root.unmount());
            container.remove();
        }
    };
}

function button(container: HTMLElement, name: string): HTMLButtonElement {
    const found = [...container.querySelectorAll('button')].find((entry) => entry.textContent === name);
    if (!found) {
        throw new Error(`Missing button: ${name}`);
    }
    return found;
}

async function click(container: HTMLElement, name: string): Promise<void> {
    await act(async () => button(container, name).click());
}
