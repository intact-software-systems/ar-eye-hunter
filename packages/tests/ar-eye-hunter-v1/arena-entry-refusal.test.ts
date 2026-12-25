// @vitest-environment happy-dom
import {
    arenaMembershipSnapshot,
    ArenaRuntimeTestHarness,
    emitAuthState,
    mockRallar,
    renderArenaOperations,
    requireButton,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import type { GroupDirectoryEntry } from '@shared/api/group-directory/group-directory-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { arenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-room-entry.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const OPEN_ARENA = { applicationId: 'ar-eye-hunter', workspaceId: 'default', groupId: 'open-arena' };
const ARENA_FULL = 'This arena is full. Choose another one or start your own.';
const DENIED = 'Room entry was denied. Check that the room and invitation or code are still valid.';
const NOT_CREATED = 'Could not create the arena. Check your connection and try again.';
const NO_ANSWER = 'Could not enter the room. Check your connection and retry.';
const TOO_MANY = 'The server is taking no more entries right now. Wait a moment and retry.';
const NOT_FINISHED = Object.assign(new Error('Joined room open-arena, but entering it failed.'), {
    name: 'RallarRoomJoinPartialFailureError',
    joinedRoom: createGroupSnapshotFixture({ ...OPEN_ARENA, sessionIds: ['session-1'] })
});

const REFUSALS = [
    { refusal: 'a full arena', error: apiRefusal(403, 'group-full'), sentence: ARENA_FULL },
    { refusal: 'an arena by invitation only', error: apiRefusal(403, 'group-invite-required'), sentence: DENIED },
    {
        refusal: 'a server that takes no more entries',
        error: apiRefusal(429, 'rate-limited'),
        sentence: TOO_MANY
    },
    { refusal: 'no answer', error: new TypeError('Failed to fetch'), sentence: NO_ANSWER },
    {
        refusal: 'an admission that did not finish',
        error: NOT_FINISHED,
        sentence: 'Room admission succeeded, but finishing entry failed. Retry to reconnect.'
    }
];

describe('what an arena says when it does not let the player in', () => {
    const arena = new ArenaRuntimeTestHarness();
    const roomStates = new SynchronousNotifications<RallarRoomState>((error) => {
        throw error;
    });
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        arena.reset();
        roomStates.clear();
        mockRallar.rooms.onChange.mockImplementation((listener) => roomStates.subscribe(listener).unsubscribe);
        mockRallar.rooms.refresh.mockResolvedValue({
            rooms: [{ roomId: 'arena-1', name: 'AR Eye Hunter Arena', snapshot: arenaMembershipSnapshot() }],
            currentRoomId: 'arena-1'
        });
        container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        await arena.dispose();
    });

    it.each(REFUSALS)('says it once after a click on a row: $refusal', async ({ error, sentence }) => {
        await openOperations([openArena({ isFull: false })]);
        mockRallar.rooms.enter.mockRejectedValue(error);
        mockRallar.rooms.directory.mockResolvedValue({ entries: [openArena({ isFull: true })], nextCursor: null });

        await act(async () => requireRow().click());
        await renderArenaOperations(arena, root);

        expect(readTimesShown(sentence)).toBe(1);
        expect(arena.current?.error).toBe(sentence);
        expect(container.textContent).not.toContain('failed: ');
        expect(requireRow().disabled).toBe(true);
        expect(requireRow().textContent).toContain('Full');
        expect(arena.current?.roomId).toBe('arena-1');
    });

    it('says nothing of a row to a player who signed in meanwhile', async () => {
        await openOperations([openArena({ isFull: false })]);
        const entry = Promise.withResolvers<never>();
        mockRallar.rooms.enter.mockReturnValue(entry.promise);
        await act(async () => requireRow().click());
        await emitAuthState({ authenticated: true, reason: 'login', session: { ...session, sessionId: 'replacement' } });

        await act(async () => entry.reject(apiRefusal(403, 'group-full')));

        expect(arena.current?.error).toBeUndefined();
    });

    it('takes the refusal back once the player watches an arena instead', async () => {
        await openOperations([openArena({ isFull: false })]);
        mockRallar.rooms.enter.mockRejectedValue(apiRefusal(403, 'group-full'));
        await act(async () => requireRow().click());
        await renderArenaOperations(arena, root);
        expect(readTimesShown(ARENA_FULL)).toBe(1);

        await act(async () => requireButton(container, 'Watch · 0/16').click());
        await renderArenaOperations(arena, root);

        expect(readTimesShown(ARENA_FULL)).toBe(0);
    });

    it.each(REFUSALS.slice(0, 1))('says it once to a spectator who joins as player: $refusal', async ({ error, sentence }) => {
        const joined = arenaMembershipSnapshot();
        const snapshot = {
            ...joined,
            members: joined.members.map((member) => member.principalId === session.clientId ? { ...member, role: 'spectator' as const } : member)
        };
        const state = {
            ...mockRallar.rooms.state(),
            currentRoom: snapshot,
            rooms: [{ roomId: 'arena-1', name: 'AR Eye Hunter Arena', snapshot }]
        };
        mockRallar.rooms.state.mockReturnValue(state);
        mockRallar.start.mockResolvedValue({ session, connected: true, roomState: state });
        await openOperations([]);
        mockRallar.rooms.join.mockRejectedValue(error);

        await act(async () => requireButton(container, 'Join as player').click());
        await renderArenaOperations(arena, root);

        expect(container.textContent).not.toContain('failed: ');
        expect(readTimesShown(sentence)).toBe(1);
        expect(arena.current?.spectating).toBe(true);
    });

    it.each([
        { refusal: 'a refusal', answer: () => Promise.reject(apiRefusal(429, 'rate-limited')), sentence: TOO_MANY },
        {
            refusal: 'no arena with a seat',
            answer: () => Promise.resolve({ status: 'unavailable' as const }),
            sentence: 'No available arena. Try again or create one.'
        }
    ])('says it once after Quick Join: $refusal', async ({ answer, sentence }) => {
        await openOperations([]);
        mockRallar.rooms.quickJoin.mockImplementation(answer);

        await press('Quick Join');

        expect(container.textContent).not.toContain('failed: ');
        expect(readTimesShown(sentence)).toBe(1);
        expect(requireButton(container, 'Quick Join').disabled).toBe(false);
        expect(arena.current?.roomId).toBe('arena-1');
    });

    it.each([
        { refusal: 'no answer', error: new TypeError('Failed to fetch'), sentence: NOT_CREATED },
        {
            refusal: 'an arena created but not entered',
            error: NOT_FINISHED,
            sentence: 'The arena was created, but connecting failed. Refresh your rooms and select it to retry.'
        }
    ])('says it once after New Arena: $refusal', async ({ error, sentence }) => {
        await openOperations([]);
        mockRallar.rooms.createAndSwitch.mockRejectedValue(error);

        await press('New Arena');

        expect(container.textContent).not.toContain('failed: ');
        expect(readTimesShown(sentence)).toBe(1);
        expect(requireButton(container, 'New Arena').disabled).toBe(false);
        expect(arena.current?.roomId).toBe('arena-1');
    });

    it.each(
        [
            { control: 'row', way: 'the reference form', enter: enterByReference },
            { control: 'Quick Join', way: 'the reference form', enter: enterByReference },
            { control: 'New Arena', way: 'the reference form', enter: enterByReference },
            { control: 'row', way: 'Move together', enter: moveTogether },
            { control: 'Quick Join', way: 'Move together', enter: moveTogether },
            { control: 'New Arena', way: 'Move together', enter: moveTogether },
            { control: 'Quick Join', way: 'a row', enter: enterByRow }
        ] as const
    )('takes back what $control said once the player is in another arena by $way', async ({ control, enter }) => {
        await openOperations([openArena({ isFull: false })]);
        const sentence = await pressRefused(control);
        expect(readTimesShown(sentence)).toBe(1);

        await enter();
        await renderArenaOperations(arena, root);

        expect(arena.current?.roomId).toBe('open-arena');
        expect(readTimesShown(sentence)).toBe(0);
    });

    it.each(
        [
            { first: 'Quick Join', second: 'row' },
            { first: 'New Arena', second: 'row' },
            { first: 'row', second: 'New Arena' }
        ] as const
    )('says only what $second said after $first was refused as well', async ({ first, second }) => {
        await openOperations([openArena({ isFull: false })]);
        const earlier = await pressRefused(first);

        const latest = await pressRefused(second);

        expect(readTimesShown(earlier)).toBe(0);
        expect(readTimesShown(latest)).toBe(1);
    });

    it('takes the refusal of a row back when the player tries the reference form, whose own message is shown', async () => {
        await openOperations([openArena({ isFull: false })]);
        const sentence = await pressRefused('row');
        mockRallar.rooms.join.mockRejectedValue(apiRefusal(403, 'group-invite-required'));

        await submitReference('private-arena');
        await renderArenaOperations(arena, root);

        expect(readTimesShown(sentence)).toBe(0);
        expect(readTimesShown(DENIED)).toBe(1);
    });

    it('says nothing of a row that is refused after the player entered another arena', async () => {
        await openOperations([openArena({ isFull: false })]);
        const entry = Promise.withResolvers<never>();
        mockRallar.rooms.enter.mockReturnValue(entry.promise);
        await act(async () => requireRow().click());
        await publishRoom('second-arena');

        await act(async () => entry.reject(new TypeError('Failed to fetch')));
        await renderArenaOperations(arena, root);

        expect(arena.current?.roomId).toBe('second-arena');
        expect(readTimesShown(NO_ANSWER)).toBe(0);
    });

    it('keeps the newer refusal when an older attempt fails later', async () => {
        await openOperations([openArena({ isFull: false })]);
        const entry = Promise.withResolvers<never>();
        mockRallar.rooms.enter.mockReturnValue(entry.promise);
        await act(async () => requireRow().click());
        const latest = await pressRefused('Quick Join');

        await act(async () => entry.reject(new TypeError('Failed to fetch')));
        await renderArenaOperations(arena, root);

        expect(readTimesShown(latest)).toBe(1);
        expect(readTimesShown(NO_ANSWER)).toBe(0);
    });

    async function press(label: string): Promise<void> {
        await act(async () => requireButton(container, label).click());
        await renderArenaOperations(arena, root);
    }

    /** Presses `control`, which the server refuses, and answers the sentence this shows; each control has its own. */
    async function pressRefused(control: 'row' | 'Quick Join' | 'New Arena'): Promise<string> {
        if (control === 'row') {
            mockRallar.rooms.enter.mockRejectedValueOnce(apiRefusal(403, 'group-full'));
            await act(async () => requireRow().click());
            await renderArenaOperations(arena, root);
            return ARENA_FULL;
        }
        mockRallar.rooms.quickJoin.mockRejectedValueOnce(apiRefusal(429, 'rate-limited'));
        mockRallar.rooms.createAndSwitch.mockRejectedValueOnce(apiRefusal(503, 'unavailable'));
        await press(control);
        return control === 'Quick Join' ? TOO_MANY : NOT_CREATED;
    }

    /** What the platform tells the page once the player is in `groupId`, by whatever way. */
    async function publishRoom(groupId: string): Promise<void> {
        const snapshot = createGroupSnapshotFixture({ ...OPEN_ARENA, groupId, sessionIds: ['session-1'] });
        const state = { rooms: [], members: [], currentRoomId: groupId, currentRoomRef: snapshot.group, currentRoom: snapshot };
        mockRallar.rooms.state.mockReturnValue(state);
        mockRallar.rooms.refresh.mockResolvedValue(state);
        await act(async () => roomStates.publishLatest(state));
    }

    /** Move together enters without the page's own actions, so the page hears of it from the platform alone. */
    async function moveTogether(): Promise<void> {
        await publishRoom('open-arena');
    }

    async function enterByRow(): Promise<void> {
        mockRallar.rooms.enter.mockResolvedValue({ roomId: 'open-arena' });
        mockRallar.rooms.refresh.mockResolvedValue({ rooms: [], currentRoomId: 'open-arena' });
        await act(async () => requireRow().click());
    }

    async function enterByReference(): Promise<void> {
        mockRallar.rooms.join.mockResolvedValue(createGroupSnapshotFixture({ ...OPEN_ARENA, sessionIds: ['session-1'] }));
        await submitReference('open-arena');
        await publishRoom('open-arena');
    }

    async function submitReference(groupId: string): Promise<void> {
        const reference = [...container.querySelectorAll('label')]
            .find((label) => label.textContent === 'Room reference')?.querySelector('input');
        if (!reference) {
            throw new Error('The page does not show the reference form.');
        }
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(reference, groupId);
            reference.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => {
            reference.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        });
        await waitForState(() => ['entered', 'failed'].includes(arenaRoomEntry.getState().status));
    }

    async function openOperations(entries: readonly GroupDirectoryEntry[]): Promise<void> {
        mockRallar.rooms.directory.mockResolvedValue({ entries, nextCursor: null });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected' && arena.current.openRooms.length === entries.length);
        await renderArenaOperations(arena, root);
    }

    function requireRow(): HTMLButtonElement {
        const row = container.querySelector<HTMLButtonElement>('button.room-row[data-room-id="open-arena"]');
        if (!row) {
            throw new Error('The list does not show the open arena.');
        }
        return row;
    }

    function readTimesShown(sentence: string): number {
        return (container.textContent ?? '').split(sentence).length - 1;
    }
});

/** The server's answer as the page receives it, whose own message is the method, the path and the JSON. */
function apiRefusal(status: number, code: string): ApiHttpError {
    return new ApiHttpError(
        'PUT',
        '/api/state/apps/ar-eye-hunter/workspaces/default/groups/open-arena/members/hunter-1/requests/1',
        status,
        JSON.stringify({
            type: 'api-mutation-failure',
            version: 'canonical.v2',
            code,
            status,
            message: 'The server refused.',
            issues: null,
            denial: { code, message: 'The server refused.', details: null },
            retry: null
        })
    );
}

function openArena({ isFull }: Pick<GroupDirectoryEntry, 'isFull'>): GroupDirectoryEntry {
    return {
        groupRef: OPEN_ARENA,
        displayName: 'AR Eye Hunter Arena: Open',
        kind: 'room',
        joinMode: 'open',
        memberCount: 1,
        onlineMemberCount: 1,
        playerCount: 1,
        onlinePlayerCount: 1,
        spectatorCount: 0,
        maxSpectators: 16,
        maxMembers: 2,
        isFull,
        lifecycleState: 'active',
        peerRttMs: null
    };
}
