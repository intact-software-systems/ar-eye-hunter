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
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { arenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-room-entry.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const OPEN_ARENA = { applicationId: 'ar-eye-hunter', workspaceId: 'default', groupId: 'open-arena' };
const ROOM_FULL = 'This room is full. Choose another one or start your own.';
const DENIED = 'Room entry was denied. Check that the room and invitation or code are still valid.';
const NOT_CREATED = 'Could not create the arena. Check your connection and try again.';
const NO_ANSWER = 'Could not enter the room. Check your connection and retry.';
const TOO_MANY = 'The server is taking no more entries right now. Wait a moment and retry.';
const NOT_FINISHED = Object.assign(new Error('Joined room open-arena, but entering it failed.'), {
    name: 'RallarRoomJoinPartialFailureError',
    joinedRoom: createGroupSnapshotFixture({ ...OPEN_ARENA, sessionIds: ['session-1'] })
});

const REFUSALS = [
    { refusal: 'a full arena', error: apiRefusal(403, 'group-full'), sentence: ROOM_FULL },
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

    it.each([
        { before: 'came by the reference form', reference: 'arena-1', admitted: true, remembered: 'entered' },
        { before: 'was refused by the reference form', reference: 'private-arena', admitted: false, remembered: 'idle' }
    ])('says only that to a spectator who $before and is refused as player', async ({ reference, admitted, remembered }) => {
        const snapshot = seatAsSpectator();
        await openOperations([]);
        if (admitted) {
            mockRallar.rooms.join.mockResolvedValueOnce(snapshot);
        }
        else {
            mockRallar.rooms.join.mockRejectedValueOnce(apiRefusal(403, 'group-invite-required'));
        }
        await submitReference(reference);
        mockRallar.rooms.join.mockRejectedValueOnce(apiRefusal(403, 'group-full'));

        await press('Join as player');

        expect(readTimesShown(ROOM_FULL)).toBe(1);
        expect(readTimesShown(DENIED)).toBe(0);
        expect(arena.current?.spectating).toBe(true);
        // Room entry returns its player to an arena it entered, so a refused promotion leaves that alone.
        expect(arenaRoomEntry.getState().status).toBe(remembered);
    });

    it('says nothing of a refused Join as player to a player who left the arena meanwhile', async () => {
        seatAsSpectator();
        await openOperations([]);
        const promotion = Promise.withResolvers<never>();
        mockRallar.rooms.join.mockReturnValue(promotion.promise);
        await press('Join as player');
        await press('Leave arena');
        const none = { rooms: [], members: [], currentRoomId: undefined, currentRoomRef: undefined, currentRoom: undefined, shownRoom: undefined };
        mockRallar.rooms.state.mockReturnValue(none);
        mockRallar.rooms.refresh.mockResolvedValue(none);
        await act(async () => roomStates.publishLatest(none));

        await act(async () => promotion.reject(apiRefusal(403, 'group-full')));
        await renderArenaOperations(arena, root);

        expect(arena.current?.roomId).toBeUndefined();
        expect(readTimesShown(ROOM_FULL)).toBe(0);
    });

    it('keeps the room a spectator is looking at when they are refused as player', async () => {
        seatAsSpectator();
        await openOperations([]);
        const roomRef = { ...OPEN_ARENA, groupId: 'scheduled-arena' };
        arenaRoomEntry.enter({ intent: 'preview-session', roomRef, joinCode: null, participation: 'player' });
        await act(async () => arenaRoomEntry.resume());
        mockRallar.rooms.join.mockRejectedValueOnce(apiRefusal(403, 'group-full'));

        await press('Join as player');

        expect(readTimesShown(ROOM_FULL)).toBe(1);
        expect(arenaRoomEntry.getState()).toMatchObject({ status: 'preview', destination: { roomRef } });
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

    it('takes back what Quick Join said once Move together took the player to another arena', async () => {
        await openOperations([]);
        const sentence = await pressRefused('Quick Join');
        expect(readTimesShown(sentence)).toBe(1);

        await publishRoom('open-arena');
        await renderArenaOperations(arena, root);

        expect(arena.current?.roomId).toBe('open-arena');
        expect(readTimesShown(sentence)).toBe(0);
    });

    it('says only what the row said after Quick Join was refused as well', async () => {
        await openOperations([openArena({ isFull: false })]);
        const earlier = await pressRefused('Quick Join');

        const latest = await pressRefused('row');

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

    it('says that the arena is full to a player who came by the reference form, and enters on a retry', async () => {
        await openOperations([]);
        mockRallar.rooms.join.mockRejectedValueOnce(apiRefusal(403, 'group-full'));

        await submitReference('open-arena');
        await renderArenaOperations(arena, root);

        expect(readTimesShown(ROOM_FULL)).toBe(1);
        expect(readTimesShown(DENIED)).toBe(0);
        expect(requireButton(container, 'Quick Join').disabled).toBe(false);
        expect(requireButton(container, 'New Arena').disabled).toBe(false);

        mockRallar.rooms.join.mockResolvedValueOnce(createGroupSnapshotFixture({ ...OPEN_ARENA, sessionIds: ['session-1'] }));
        await press('Retry room entry');

        expect(arenaRoomEntry.getState().status).toBe('entered');
        expect(readTimesShown(ROOM_FULL)).toBe(0);
    });

    it('says that Quick Join was refused although the arena of an earlier row was entered meanwhile', async () => {
        await openOperations([openArena({ isFull: false })]);
        mockRallar.rooms.enter.mockReturnValue(new Promise(() => undefined));
        const quickJoin = Promise.withResolvers<never>();
        mockRallar.rooms.quickJoin.mockReturnValue(quickJoin.promise);
        await act(async () => requireRow().click());
        await press('Quick Join');
        await publishRoom('open-arena');

        await act(async () => quickJoin.reject(apiRefusal(429, 'rate-limited')));
        await renderArenaOperations(arena, root);

        expect(arena.current?.roomId).toBe('open-arena');
        expect(readTimesShown(TOO_MANY)).toBe(1);
    });

    it.each([
        { later: 'fails', failure: new TypeError('Failed to fetch'), sentence: NO_ANSWER },
        {
            later: 'could not leave the previous arena',
            failure: Object.assign(new Error('Joined open-arena, but leaving arena-1 failed.'), {
                name: 'RallarRoomSwitchPartialFailureError',
                operation: 'join',
                joinedRoom: createGroupSnapshotFixture({ ...OPEN_ARENA, sessionIds: ['session-1'] })
            }),
            sentence: 'You are in the arena, but leaving the previous arena failed. Your membership there may remain.'
        }
    ])('keeps the refusal of Quick Join when an earlier row $later afterwards', async ({ failure, sentence }) => {
        await openOperations([openArena({ isFull: false })]);
        const entry = Promise.withResolvers<never>();
        mockRallar.rooms.enter.mockReturnValue(entry.promise);
        await act(async () => requireRow().click());
        await publishRoom('open-arena');
        const latest = await pressRefused('Quick Join');

        await act(async () => entry.reject(failure));
        await renderArenaOperations(arena, root);

        expect(readTimesShown(latest)).toBe(1);
        expect(readTimesShown(sentence)).toBe(0);
    });

    /** Has the server seat the player in their arena as a spectator. */
    function seatAsSpectator(): GroupSnapshot {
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
        mockRallar.rooms.refresh.mockResolvedValue(state);
        mockRallar.start.mockResolvedValue({ session, connected: true, roomState: state });
        return snapshot;
    }

    async function press(label: string): Promise<void> {
        await act(async () => requireButton(container, label).click());
        await renderArenaOperations(arena, root);
    }

    /** Presses `control`, which the server refuses, and answers the sentence this shows; each control has its own. */
    async function pressRefused(control: 'row' | 'Quick Join'): Promise<string> {
        if (control === 'Quick Join') {
            mockRallar.rooms.quickJoin.mockRejectedValueOnce(apiRefusal(429, 'rate-limited'));
            await press(control);
            return TOO_MANY;
        }
        mockRallar.rooms.enter.mockRejectedValueOnce(apiRefusal(403, 'group-full'));
        await act(async () => requireRow().click());
        await renderArenaOperations(arena, root);
        return ROOM_FULL;
    }

    /** What the platform tells the page once the player is in `groupId`, by whatever way; of Move together it hears no more. */
    async function publishRoom(groupId: string): Promise<void> {
        const snapshot = createGroupSnapshotFixture({ ...OPEN_ARENA, groupId, sessionIds: ['session-1'] });
        const state = { rooms: [], members: [], currentRoomId: groupId, currentRoomRef: snapshot.group, currentRoom: snapshot, shownRoom: snapshot };
        mockRallar.rooms.state.mockReturnValue(state);
        mockRallar.rooms.refresh.mockResolvedValue(state);
        await act(async () => roomStates.publishLatest(state));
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
