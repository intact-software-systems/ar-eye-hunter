// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupJoinCodeResponse } from '@shared/api/state-types.ts';
import { ArenaRoomHosting } from '../../../apps/ar-eye-hunter-v1/src/arena-ui/arena-room-hosting.tsx';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const facade = vi.hoisted(() => ({ session: vi.fn(), rooms: { state: vi.fn(), onChange: () => () => undefined, rotateJoinCode: vi.fn(), update: vi.fn() } }));
vi.mock('@shared-web/browser/rallar.ts', () => ({ rallar: facade }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; }).IS_REACT_ACT_ENVIRONMENT = true;

it('clears a generated code when the host session changes in the same room', async () => {
    const { session, snapshot, arena } = createHostFixture();
    facade.session.mockReturnValue(session);
    facade.rooms.state.mockReturnValue({ currentRoomRef: snapshot.group });
    facade.rooms.rotateJoinCode.mockResolvedValue({ joinCode: 'session-owned-code', expiresAtEpochMs: 4_000_000_000_000, snapshot });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena })));
        const rotate = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Rotate room code');
        if (!rotate) {
            throw new Error('The host must be able to rotate the private room code');
        }
        await act(async () => rotate.click());
        expect(container.querySelector('input')?.value).toContain('session-owned-code');
        const replacement = { ...session, sessionId: 'replacement-session' };
        facade.session.mockReturnValue(replacement);
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena: { ...arena, session: replacement } })));
        expect(container.querySelector('input')?.value).toBe('');
        expect(container.textContent).not.toContain('session-owned-code');
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it.each(['room', 'session'] as const)('ignores a failed rotation after the host %s changes', async (identity) => {
    const { session, snapshot, arena } = createHostFixture();
    facade.session.mockReturnValue(session);
    facade.rooms.state.mockReturnValue({ currentRoomRef: snapshot.group });
    const rotation = Promise.withResolvers<GroupJoinCodeResponse>();
    facade.rooms.rotateJoinCode.mockReturnValue(rotation.promise);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena })));
        const rotate = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Rotate room code');
        if (!rotate) {
            throw new Error('The host must be able to rotate the private room code');
        }
        await act(async () => rotate.click());
        const nextSession = identity === 'session' ? { ...session, sessionId: 'replacement-session' } : session;
        const nextGroup = { ...snapshot.group, groupId: identity === 'room' ? 'another-arena' : snapshot.group.groupId };
        facade.session.mockReturnValue(nextSession);
        facade.rooms.state.mockReturnValue({ currentRoomRef: nextGroup });
        await act(async () =>
            root.render(createElement(ArenaRoomHosting, {
                arena: {
                    ...arena,
                    session: nextSession,
                    roomId: nextGroup.groupId,
                    rooms: [{ ...arena.rooms[0], roomId: nextGroup.groupId, roomRef: nextGroup, snapshot: { ...snapshot, group: nextGroup } }]
                }
            }))
        );
        await act(async () => rotation.reject(new Error('The previous room rotation failed')));
        expect(container.querySelector('[role="alert"]')).toBeNull();
        const create = [...container.querySelectorAll('button')].find((button) => button.textContent === 'New unlisted arena');
        expect(create?.disabled).toBe(false);
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it('keeps rotation disabled while creation publishes its initial code', async () => {
    const { session, snapshot, arena } = createHostFixture();
    const created = { ...snapshot, group: { ...snapshot.group, groupId: 'created-arena' } };
    facade.session.mockReturnValue(session);
    facade.rooms.state.mockReturnValue({ currentRoomRef: snapshot.group });
    const rotation = Promise.withResolvers<GroupJoinCodeResponse>();
    facade.rooms.rotateJoinCode.mockReturnValue(rotation.promise);
    const creating = {
        ...arena,
        createArenaRoom: async () => {
            facade.rooms.state.mockReturnValue({ currentRoomRef: created.group });
            return created;
        }
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena: creating })));
        const create = [...container.querySelectorAll('button')].find((button) => button.textContent === 'New code arena');
        if (!create) {
            throw new Error('The host must be able to create a code arena');
        }
        await act(async () => create.click());
        await act(async () =>
            root.render(createElement(ArenaRoomHosting, {
                arena: {
                    ...creating,
                    roomId: created.group.groupId,
                    rooms: [{ ...arena.rooms[0], roomId: created.group.groupId, roomRef: created.group, snapshot: created }]
                }
            }))
        );
        const rotate = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Rotate room code');
        expect(rotate?.disabled).toBe(true);
        await act(async () => rotation.resolve({ joinCode: 'initial-code', expiresAtEpochMs: 4_000_000_000_000, snapshot: created }));
        expect(rotate?.disabled).toBe(false);
        expect(container.querySelector('input')?.value).toContain('initial-code');
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it.each(['success', 'failure'] as const)('ignores a superseded rotation %s after hosting another room and returning', async (outcome) => {
    const { session, snapshot, arena } = createHostFixture();
    const other = { ...snapshot, group: { ...snapshot.group, groupId: 'another-arena' } };
    facade.session.mockReturnValue(session);
    facade.rooms.state.mockReturnValue({ currentRoomRef: snapshot.group });
    const oldRotation = Promise.withResolvers<GroupJoinCodeResponse>();
    facade.rooms.rotateJoinCode.mockReturnValueOnce(oldRotation.promise);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena })));
        const rotate = () => {
            const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === 'Rotate room code');
            if (!button) {
                throw new Error('The host must be able to rotate the room code');
            }
            expect(button.disabled).toBe(false);
            button.click();
        };
        await act(async () => rotate());
        for (const current of [other, snapshot]) {
            facade.rooms.state.mockReturnValue({ currentRoomRef: current.group });
            facade.rooms.rotateJoinCode.mockResolvedValueOnce({ joinCode: 'latest-code', expiresAtEpochMs: 4_000_000_000_000, snapshot: current });
            await act(async () =>
                root.render(createElement(ArenaRoomHosting, {
                    arena: {
                        ...arena,
                        roomId: current.group.groupId,
                        rooms: [{ ...arena.rooms[0], roomId: current.group.groupId, roomRef: current.group, snapshot: current }]
                    }
                }))
            );
            await act(async () => rotate());
        }
        expect(container.querySelector('input')?.value).toContain('latest-code');
        await act(async () => {
            if (outcome === 'success') {
                oldRotation.resolve({ joinCode: 'obsolete-code', expiresAtEpochMs: 4_000_000_000_000, snapshot });
            }
            else {
                oldRotation.reject(new Error('The obsolete rotation failed'));
            }
        });
        expect(container.querySelector('input')?.value).toContain('latest-code');
        expect(container.querySelector('[role="alert"]')).toBeNull();
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it.each(['before', 'during'] as const)('keeps the created room code delivered %s a room-cache gap', async (delivery) => {
    const { session, snapshot, arena } = createHostFixture();
    facade.session.mockReturnValue(session);
    facade.rooms.state.mockReturnValue({ currentRoomRef: snapshot.group });
    const rotation = Promise.withResolvers<GroupJoinCodeResponse>();
    facade.rooms.rotateJoinCode.mockReturnValueOnce(rotation.promise);
    const response = { joinCode: 'created-code', expiresAtEpochMs: 4_000_000_000_000, snapshot };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena })));
        const create = [...container.querySelectorAll('button')].find((button) => button.textContent === 'New code arena');
        expect(create?.disabled).toBe(false);
        await act(async () => create?.click());
        if (delivery === 'before') {
            await act(async () => rotation.resolve(response));
            expect(container.querySelector('input')?.value).toContain('created-code');
        }
        facade.rooms.state.mockReturnValue({ currentRoomRef: undefined });
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena: { ...arena, roomId: undefined, rooms: [] } })));
        if (delivery === 'during') {
            await act(async () => rotation.resolve(response));
        }
        facade.rooms.state.mockReturnValue({ currentRoomRef: snapshot.group });
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena })));
        expect(container.querySelector('input')?.value).toContain('created-code');
        expect(container.querySelector('[role="alert"]')).toBeNull();
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it('publishes the created room code before the room cache observes the host presence', async () => {
    const { session, snapshot, arena } = createHostFixture();
    const created = { ...snapshot, group: { ...snapshot.group, groupId: 'created-arena' } };
    facade.session.mockReturnValue(session);
    // The adopted presence snapshot does not list the host yet, so the cache resolves no current room.
    facade.rooms.state.mockReturnValue({ currentRoomRef: undefined });
    facade.rooms.rotateJoinCode.mockReset();
    facade.rooms.rotateJoinCode.mockResolvedValueOnce({ joinCode: 'created-code', expiresAtEpochMs: 4_000_000_000_000, snapshot: created });
    const creating = { ...arena, roomId: undefined, rooms: [], createArenaRoom: async () => created };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena: creating })));
        const create = [...container.querySelectorAll('button')].find((button) => button.textContent === 'New code arena');
        await act(async () => create?.click());
        expect(facade.rooms.rotateJoinCode).toHaveBeenCalledWith(created.group);
        await act(async () =>
            root.render(createElement(ArenaRoomHosting, {
                arena: {
                    ...creating,
                    roomId: created.group.groupId,
                    rooms: [{ ...arena.rooms[0], roomId: created.group.groupId, roomRef: created.group, snapshot: created }]
                }
            }))
        );
        expect(container.querySelector('input')?.value).toContain('created-code');
        expect(container.querySelector('[role="alert"]')).toBeNull();
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it('keeps the created room code off another room the host moved to while the room was being created', async () => {
    const { session, snapshot, arena } = createHostFixture();
    const created = { ...snapshot, group: { ...snapshot.group, groupId: 'created-arena' } };
    facade.session.mockReturnValue(session);
    facade.rooms.state.mockReturnValue({ currentRoomRef: undefined });
    facade.rooms.rotateJoinCode.mockReset();
    facade.rooms.rotateJoinCode.mockResolvedValueOnce({ joinCode: 'created-code', expiresAtEpochMs: 4_000_000_000_000, snapshot: created });
    const creation = Promise.withResolvers<typeof created>();
    const creating = { ...arena, createArenaRoom: () => creation.promise };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena: { ...creating, roomId: undefined, rooms: [] } })));
        const create = [...container.querySelectorAll('button')].find((button) => button.textContent === 'New code arena');
        await act(async () => create?.click());
        facade.rooms.state.mockReturnValue({ currentRoomRef: snapshot.group });
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena: creating })));
        await act(async () => creation.resolve(created));
        // The created room still needs its code; it is held for that room and never shown for the room the host is in.
        expect(facade.rooms.rotateJoinCode).toHaveBeenCalledWith(created.group);
        expect(container.querySelector('input')?.value).toBe('');
        expect(container.textContent).not.toContain('created-code');
        const rotate = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Rotate room code');
        expect(rotate?.disabled).toBe(false);
        facade.rooms.state.mockReturnValue({ currentRoomRef: created.group });
        await act(async () =>
            root.render(createElement(ArenaRoomHosting, {
                arena: {
                    ...creating,
                    roomId: created.group.groupId,
                    rooms: [{ ...arena.rooms[0], roomId: created.group.groupId, roomRef: created.group, snapshot: created }]
                }
            }))
        );
        expect(container.querySelector('input')?.value).toContain('created-code');
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it('does not rotate a created room for a session that replaced the creator before the create returned', async () => {
    const { session, snapshot, arena } = createHostFixture();
    const created = { ...snapshot, group: { ...snapshot.group, groupId: 'created-arena' } };
    facade.session.mockReturnValue(session);
    facade.rooms.state.mockReturnValue({ currentRoomRef: undefined });
    // Server-side join codes: a rotate records the code it issues for the room it names.
    const issuedJoinCodes = new Map<string, string>();
    facade.rooms.rotateJoinCode.mockReset();
    facade.rooms.rotateJoinCode.mockImplementation(async (room: typeof created.group) => {
        issuedJoinCodes.set(room.groupId, 'creator-code');
        return { joinCode: 'creator-code', expiresAtEpochMs: 4_000_000_000_000, snapshot: created };
    });
    const creation = Promise.withResolvers<typeof created>();
    const creating = { ...arena, roomId: undefined, rooms: [], createArenaRoom: () => creation.promise };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena: creating })));
        const create = [...container.querySelectorAll('button')].find((button) => button.textContent === 'New code arena');
        await act(async () => create?.click());
        // The facade session changes before React re-renders the hosting view with the replacement.
        const replacement = { ...session, sessionId: 'replacement-session' };
        facade.session.mockReturnValue(replacement);
        await act(async () => creation.resolve(created));
        expect(issuedJoinCodes.has(created.group.groupId)).toBe(false);
        await act(async () =>
            root.render(createElement(ArenaRoomHosting, {
                arena: {
                    ...creating,
                    session: replacement,
                    roomId: created.group.groupId,
                    rooms: [{ ...arena.rooms[0], roomId: created.group.groupId, roomRef: created.group, snapshot: created }]
                }
            }))
        );
        expect(container.querySelector('input')?.value).toBe('');
        expect(container.textContent).not.toContain('creator-code');
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it.each(
    [
        { phase: 'creating', shown: undefined },
        { phase: 'rotating', shown: 'Could not rotate the room code. No new code is available; try again.' }
    ] as const
)('leaves a failure while creating to the page and reports one while rotating: $phase', async ({ phase, shown }) => {
    const { session, snapshot, arena } = createHostFixture();
    const created = { ...snapshot, group: { ...snapshot.group, groupId: 'created-arena' } };
    facade.session.mockReturnValue(session);
    // The host was in a room before creating; the cache no longer resolves it and has not yet resolved the created room.
    facade.rooms.state.mockReturnValue({ currentRoomRef: snapshot.group });
    facade.rooms.rotateJoinCode.mockReset();
    facade.rooms.rotateJoinCode.mockRejectedValueOnce(new Error('The initial rotation failed'));
    const creating = {
        ...arena,
        createArenaRoom: async () => {
            facade.rooms.state.mockReturnValue({ currentRoomRef: undefined });
            if (phase === 'creating') {
                throw new Error('The create failed');
            }
            return created;
        }
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena: creating })));
        const create = [...container.querySelectorAll('button')].find((button) => button.textContent === 'New code arena');
        await act(async () => create?.click());
        expect(container.querySelector('[role="alert"]')?.textContent).toBe(shown);
        expect(create?.disabled).toBe(false);
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it('reports a failed manual rotation before the room cache observes the host presence', async () => {
    const { session, arena } = createHostFixture();
    facade.session.mockReturnValue(session);
    facade.rooms.state.mockReturnValue({ currentRoomRef: undefined });
    facade.rooms.rotateJoinCode.mockReset();
    facade.rooms.rotateJoinCode.mockRejectedValueOnce(new Error('The manual rotation failed'));
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena })));
        const rotate = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Rotate room code');
        await act(async () => rotate?.click());
        expect(container.querySelector('[role="alert"]')?.textContent).toBe('Could not rotate the room code. No new code is available; try again.');
        expect(rotate?.disabled).toBe(false);
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it.each(['success', 'failure'] as const)('re-enables a listing change that ends in %s before the room cache observes the host presence', async (outcome) => {
    const { session, snapshot, arena } = createHostFixture();
    const open = { ...snapshot, group: { ...snapshot.group, joinMode: 'open' as const } };
    facade.session.mockReturnValue(session);
    facade.rooms.state.mockReturnValue({ currentRoomRef: undefined });
    facade.rooms.update.mockReset();
    if (outcome === 'success') {
        facade.rooms.update.mockResolvedValueOnce(open);
    }
    else {
        facade.rooms.update.mockRejectedValueOnce(new Error('The listing change failed'));
    }
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () =>
            root.render(createElement(ArenaRoomHosting, {
                arena: { ...arena, rooms: [{ ...arena.rooms[0], joinMode: 'open', roomRef: open.group, snapshot: open }] }
            }))
        );
        const unlist = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Unlist room');
        await act(async () => unlist?.click());
        expect(unlist?.disabled).toBe(false);
        expect(container.querySelector('[role="alert"]')?.textContent).toBe(
            outcome === 'failure' ? 'Could not change room listing. Check your connection and try again.' : undefined
        );
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it('keeps a listing failure from a room the host left off the room the host moved to', async () => {
    const { session, snapshot, arena } = createHostFixture();
    const open = { ...snapshot, group: { ...snapshot.group, joinMode: 'open' as const } };
    const other = { ...open, group: { ...open.group, groupId: 'another-arena' } };
    facade.session.mockReturnValue(session);
    facade.rooms.state.mockReturnValue({ currentRoomRef: undefined });
    const listingChange = Promise.withResolvers<typeof open>();
    facade.rooms.update.mockReset();
    facade.rooms.update.mockReturnValueOnce(listingChange.promise);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const render = (current: typeof open) =>
        root.render(createElement(ArenaRoomHosting, {
            arena: {
                ...arena,
                roomId: current.group.groupId,
                rooms: [{ ...arena.rooms[0], roomId: current.group.groupId, joinMode: 'open', roomRef: current.group, snapshot: current }]
            }
        }));
    try {
        await act(async () => render(open));
        const unlist = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Unlist room');
        await act(async () => unlist?.click());
        await act(async () => render(other));
        await act(async () => listingChange.reject(new Error('The departed room listing change failed')));
        expect(container.querySelector('[role="alert"]')).toBeNull();
        const otherUnlist = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Unlist room');
        expect(otherUnlist?.disabled).toBe(false);
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it('discards an unfinished rotation when the host leaves and returns without rotating again', async () => {
    const { session, snapshot, arena } = createHostFixture();
    const other = { ...snapshot, group: { ...snapshot.group, groupId: 'another-room' } };
    facade.session.mockReturnValue(session);
    facade.rooms.state.mockReturnValue({ currentRoomRef: snapshot.group });
    const rotation = Promise.withResolvers<GroupJoinCodeResponse>();
    facade.rooms.rotateJoinCode.mockReturnValueOnce(rotation.promise);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(createElement(ArenaRoomHosting, { arena })));
        const rotate = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Rotate room code');
        if (!rotate) {
            throw new Error('The host must be able to rotate the room code');
        }
        await act(async () => rotate.click());
        for (const current of [other, snapshot]) {
            facade.rooms.state.mockReturnValue({ currentRoomRef: current.group });
            await act(async () =>
                root.render(createElement(ArenaRoomHosting, {
                    arena: {
                        ...arena,
                        roomId: current.group.groupId,
                        rooms: [{ ...arena.rooms[0], roomId: current.group.groupId, roomRef: current.group, snapshot: current }]
                    }
                }))
            );
        }
        const returnedRotate = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Rotate room code');
        expect(returnedRotate?.disabled).toBe(false);
        await act(async () => rotation.resolve({ joinCode: 'departed-code', expiresAtEpochMs: 4_000_000_000_000, snapshot }));
        expect(container.querySelector('input')?.value).toBe('');
        expect(container.textContent).not.toContain('departed-code');
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

function createHostFixture() {
    const session: AuthSession = {
        clientId: 'host',
        sessionId: 'host-session',
        username: 'Host',
        accessToken: 'fixture-token',
        expiresAtEpochMs: 4_000_000_000_000
    };
    const room = createGroupSnapshotFixture({
        applicationId: 'ar-eye-hunter',
        workspaceId: 'default',
        groupId: 'private-arena',
        sessionIds: ['host']
    });
    const snapshot = { ...room, group: { ...room.group, joinMode: 'code' as const } };
    const arena: ComponentProps<typeof ArenaRoomHosting>['arena'] = {
        connectionState: 'connected',
        leaving: false,
        session,
        roomId: 'private-arena',
        createArenaRoom: async () => snapshot,
        rooms: [{
            roomId: 'private-arena',
            roomRef: snapshot.group,
            name: 'Private arena',
            status: 'active',
            kind: 'room',
            joinMode: 'code',
            memberCount: 1,
            onlineMemberCount: 1,
            isJoined: true,
            isCurrent: true,
            snapshot
        }]
    };
    return { session, snapshot, arena };
}
