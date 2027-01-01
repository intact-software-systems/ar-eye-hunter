// @vitest-environment happy-dom
import {
    arenaMembershipSnapshot,
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    mockRallar,
    requireButton,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import { act, createElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ArenaMatchState } from '@ar-eye-hunter/arena-contracts.ts';
import { toRoomEntryUrl } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { RallarJoinRoomOptions, RallarLeaveRoomOptions } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import { toRallarRoomSummary } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import type { GroupDirectoryEntry } from '@shared/api/group-directory/group-directory-types.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { ArenaOperations } from '../../../apps/ar-eye-hunter-v1/src/arena-ui/arena-operations.tsx';
import { ArenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/arena-ui/arena-room-entry.tsx';
import { MatchWinnerOverlay } from '../../../apps/ar-eye-hunter-v1/src/arena-ui/match-winner-overlay.tsx';
import type { ArenaConnection } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-connection-contracts.ts';
import { arenaRecentRooms, arenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-room-entry.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import { startQuietPageReloadAtSafePoint } from '../shared-web/page-reload/page-reload-fixtures.ts';

/** How long the page prepares a join before it sends it; an entry that ended meanwhile sends none. */
const JOIN_PREPARATION_MS = 20;
const LEAVE_LIMIT_MS = 20_000;
/** What enters or leaves an arena at once. */
const CONTROLS = [
    'Quick Join',
    'New Arena',
    'New unlisted arena',
    'New code arena',
    'New invite-only arena',
    'Leaving…',
    'Join as player',
    'joined row',
    'open row',
    'Watch',
    'Move together',
    'Leaving… in the result',
    'Join as player in the result',
    'Watch next match'
];
const OPEN_ARENA: GroupDirectoryEntry = {
    groupRef: { applicationId: 'ar-eye-hunter', workspaceId: 'default', groupId: 'open-arena' },
    displayName: 'Open',
    kind: 'room',
    joinMode: 'open',
    memberCount: 1,
    onlineMemberCount: 1,
    playerCount: 1,
    onlinePlayerCount: 1,
    spectatorCount: 0,
    maxSpectators: 16,
    maxMembers: 4,
    isFull: false,
    lifecycleState: 'active',
    peerRttMs: null
};
const COMPLETED_MATCH: ArenaMatchState = {
    matchId: 'finished-match',
    status: 'complete',
    enrollment: 'open',
    durationMs: 60_000,
    directorSessionId: session.sessionId,
    startedAtEpochMs: 1,
    endsAtEpochMs: 60_001,
    baseline: {}
};

describe('an arena chosen while its player is leaving one', () => {
    const arena = new ArenaRuntimeTestHarness();
    /** The arena the server has the player in. */
    let inside: string | undefined;
    /** Every arena the server let the player into. */
    let entries: string[];
    let leave: PromiseWithResolvers<void>;
    const roomListeners = new Set<(state: ReturnType<typeof mockRallar.rooms.state>) => void>();

    beforeEach(async () => {
        arena.reset();
        inside = undefined;
        entries = [];
        leave = Promise.withResolvers<void>();
        mockRallar.rooms.join.mockImplementation(join);
        mockRallar.rooms.quickJoin.mockImplementation(async () => ({
            status: 'joined',
            snapshot: await join({ ...arenaRoomRef, workspaceId: 'default' })
        }));
        mockRallar.rooms.leave.mockImplementationOnce(async ({ signal }: RallarLeaveRoomOptions) => {
            await leave.promise;
            signal?.throwIfAborted();
            inside = inside === 'arena-1' ? undefined : inside;
        });
        roomListeners.clear();
        mockRallar.rooms.onChange.mockImplementation((listener) => {
            roomListeners.add(listener);
            return () => roomListeners.delete(listener);
        });
        arenaRoomEntry.start();
        chooseByEntry('arena-1');
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await arenaRecentRooms.whenIdle();
        expect(inside).toBe('arena-1');
    });

    afterEach(async () => {
        vi.useRealTimers();
        leave.resolve();
        await arena.dispose();
        window.history.replaceState(null, '', '/');
    });

    async function join(room: GroupRef, options: RallarJoinRoomOptions = {}) {
        await new Promise((resolve) => setTimeout(resolve, JOIN_PREPARATION_MS));
        options.signal?.throwIfAborted();
        inside = room.groupId;
        entries.push(room.groupId);
        return createGroupSnapshotFixture({ ...room, sessionIds: [session.sessionId] });
    }

    function chooseByEntry(groupId: string): void {
        arenaRoomEntry.enter({
            intent: 'join',
            roomRef: { ...arenaRoomRef, workspaceId: 'default', groupId },
            joinCode: null,
            participation: 'preserve'
        });
    }

    /** Which of `CONTROLS` are disabled, for a player who watches an arena while another is open. */
    async function readDisabledControls(): Promise<readonly string[]> {
        const connection = {
            ...arena.current!,
            roomId: 'arena-1',
            rooms: [{
                ...toRallarRoomSummary({
                    snapshot: arenaMembershipSnapshot(),
                    sessionId: session.sessionId,
                    currentRoomRef: arenaRoomRef
                }),
                name: 'AR Eye Hunter Arena: Joined'
            }],
            openRooms: [OPEN_ARENA]
        };
        const page = document.createElement('div');
        const root = createRoot(page);
        const show = async (view: ReactElement) => await act(async () => root.render(view));
        const isDisabled = (selector: string) => page.querySelector<HTMLButtonElement>(selector)!.disabled;
        const toLeaveLabel = () => [...page.querySelectorAll('button')].some((button) => button.textContent === 'Leaving…') ? 'Leaving…' : 'Leave arena';
        const watching = { ...connection, spectating: true };
        await show(createElement(ArenaOperations, { arena: watching, reconnecting: false, localColor: '#00ffff', matchRemainingMs: 0 }));
        const disabled = ['Quick Join', 'New Arena', 'New unlisted arena', 'New code arena', 'New invite-only arena', toLeaveLabel(), 'Join as player']
            .filter((label) => requireButton(page, label).disabled);
        disabled.push(
            ...[
                ['joined row', '[data-room-id="arena-1"]'],
                ['open row', '[data-room-id="open-arena"]'],
                ['Watch', '[aria-label="Watch Open"]']
            ].filter(([, selector]) => isDisabled(selector)).map(([name]) => name)
        );
        if (page.textContent?.includes('Wait until you have left the arena before moving together.')) {
            disabled.push('Move together');
        }
        const showResult = async (shown: ArenaConnection) =>
            await show(createElement(MatchWinnerOverlay, {
                match: COMPLETED_MATCH,
                arena: shown,
                pageReload: startQuietPageReloadAtSafePoint(),
                onReturn: () => {}
            }));
        await showResult(watching);
        disabled.push(...[toLeaveLabel(), 'Join as player'].filter((label) => requireButton(page, label).disabled).map((label) => `${label} in the result`));
        await showResult({ ...connection, spectating: false });
        disabled.push(...['Watch next match'].filter((label) => requireButton(page, label).disabled));
        await act(async () => root.unmount());
        return disabled;
    }

    function openLink(groupId: string): void {
        const link = toRoomEntryUrl(window.location.href, {
            intent: 'join',
            roomRef: { ...arenaRoomRef, workspaceId: 'default', groupId },
            joinCode: null,
            participation: 'preserve'
        }).right;
        window.history.replaceState(null, '', new URL(link!).hash);
        window.dispatchEvent(new Event('hashchange'));
    }

    /** Presses in the entry panel: its form, or a recent room's Return. */
    async function useEntryPanel(press: (panel: HTMLElement) => void): Promise<void> {
        const panel = document.createElement('div');
        const root = createRoot(panel);
        await act(async () => root.render(createElement(ArenaRoomEntry, { arena: arena.current!, reconnecting: false })));
        await act(async () => press(panel));
        await act(async () => root.unmount());
    }

    function submitForm(panel: HTMLElement): void {
        const reference = [...panel.querySelectorAll('label')]
            .find((label) => label.textContent === 'Room reference')!.querySelector('input')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(reference, 'arena-1');
        reference.dispatchEvent(new Event('input', { bubbles: true }));
        panel.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    }

    async function pressLeave(): Promise<void> {
        await act(async () => void arena.current?.leaveRoom());
    }

    /** A leave ends the player's presence before their membership; here the platform tells the page of it in between. */
    async function endPresence(): Promise<void> {
        inside = undefined;
        const outside = { rooms: [], currentRoomId: undefined, currentRoomRef: undefined, currentRoom: undefined };
        await act(async () => roomListeners.forEach((listener) => listener(outside)));
    }

    async function passJoinPreparation(): Promise<void> {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 3 * JOIN_PREPARATION_MS));
        });
    }

    async function endLeave(outcome: 'finished' | 'refused'): Promise<void> {
        await act(async () => {
            if (outcome === 'refused') {
                leave.reject(new Error('Cannot remove the last owner'));
            }
            else {
                leave.resolve();
            }
        });
        await passJoinPreparation();
    }

    it.each(
        [
            { outcome: 'finished', destination: 'arena-1' },
            { outcome: 'finished', destination: 'arena-2' },
            { outcome: 'refused', destination: 'arena-1' },
            { outcome: 'refused', destination: 'arena-2' }
        ] as const
    )('is entered by its link for $destination once the leave is $outcome', async ({ outcome, destination }) => {
        await pressLeave();
        await act(async () => openLink(destination));
        await passJoinPreparation();
        expect(arenaRoomEntry.getState().status).toBe('joining');
        expect(inside).toBe('arena-1');

        await endLeave(outcome);

        expect(inside).toBe(destination);
        expect(arenaRoomEntry.getState()).toMatchObject({
            status: 'entered',
            destination: { roomRef: { groupId: destination } }
        });
    });

    it('is entered when the leave ends before the join could be sent', async () => {
        await pressLeave();
        await act(async () => openLink('arena-1'));

        await endLeave('finished');

        expect(inside).toBe('arena-1');
        expect(arenaRoomEntry.getState().status).toBe('entered');
    });

    it.each([
        { control: 'the entry form', choose: () => useEntryPanel(submitForm) },
        {
            control: 'Return in the recent rooms',
            choose: () => useEntryPanel((panel) => panel.querySelector<HTMLElement>('[aria-label="Return to arena-1"]')!.click())
        },
        { control: 'Watch', choose: () => act(async () => void arena.current?.watchRoom('arena-1')) }
    ])('is entered by $control once the leave is finished', async ({ choose }) => {
        await pressLeave();
        await choose();
        await passJoinPreparation();

        await endLeave('finished');

        expect(inside).toBe('arena-1');
    });

    it('is not entered when its player cancels the entry while it waits', async () => {
        await pressLeave();
        await act(async () => openLink('arena-2'));
        await passJoinPreparation();
        expect(arenaRoomEntry.getState().status).toBe('joining');
        await act(async () => arenaRoomEntry.cancel());

        await endLeave('finished');

        expect(entries).toEqual(['arena-1']);
        expect(inside).toBeUndefined();
        expect(arenaRoomEntry.getState().status).toBe('idle');
    });

    it('is not entered when its player chooses another while it waits', async () => {
        await pressLeave();
        await act(async () => openLink('arena-2'));
        await passJoinPreparation();
        expect(arenaRoomEntry.getState().status).toBe('joining');
        await act(async () => openLink('arena-3'));

        await endLeave('finished');

        expect(entries).toEqual(['arena-1', 'arena-3']);
        expect(inside).toBe('arena-3');
    });

    it('is entered when the leave does not end in time', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        await pressLeave();
        await act(async () => openLink('arena-2'));
        await act(async () => vi.advanceTimersByTimeAsync(LEAVE_LIMIT_MS - 1_000));
        expect(arenaRoomEntry.getState().status).toBe('joining');
        expect(arena.current?.leaving).toBe(true);

        await act(async () => vi.advanceTimersByTimeAsync(1_000 + JOIN_PREPARATION_MS));

        expect(inside).toBe('arena-2');
        expect(arena.current?.leaving).toBe(false);
        expect(arena.current?.error).toBe('The server did not confirm in time that you left the arena. Try again.');
    });

    it('is not taken from its player by the leave that had run out of time', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        await pressLeave();
        await act(async () => openLink('arena-1'));
        await act(async () => vi.advanceTimersByTimeAsync(LEAVE_LIMIT_MS + JOIN_PREPARATION_MS));
        expect(entries).toEqual(['arena-1', 'arena-1']);

        await act(async () => leave.resolve());

        expect(inside).toBe('arena-1');
    });

    it('is entered by the form although an entry for the same arena had failed before the leave', async () => {
        mockRallar.rooms.join.mockRejectedValueOnce(new Error('Failed to fetch'));
        await act(async () => chooseByEntry('arena-1'));
        expect(arenaRoomEntry.getState().status).toBe('failed');

        await pressLeave();
        expect(arenaRoomEntry.getState()).toMatchObject({ status: 'idle', destination: null });
        await useEntryPanel((panel) => expect(panel.textContent).not.toContain('Retry room entry'));
        await useEntryPanel(submitForm);
        await endLeave('finished');

        expect(inside).toBe('arena-1');
        expect(arenaRoomEntry.getState().status).toBe('entered');
    });

    it.each(['refused', 'out of time'])('is not entered again when its owner was already out of it and the leave is %s', async (outcome) => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        await pressLeave();
        await endPresence();
        await act(async () => {
            if (outcome === 'refused') {
                leave.reject(new Error('Cannot remove the last owner'));
            }
        });
        await act(async () => vi.advanceTimersByTimeAsync(LEAVE_LIMIT_MS + 3 * JOIN_PREPARATION_MS));

        expect(arena.current?.leaving).toBe(false);
        expect(entries).toEqual(['arena-1']);
        expect(inside).toBeUndefined();
        expect(arenaRoomEntry.getState().status).toBe('idle');
    });

    it('is left without a message, and the room list is read again, when its owner is out although the leave is refused', async () => {
        const listed = toRallarRoomSummary({ snapshot: arenaMembershipSnapshot(), sessionId: session.sessionId, currentRoomRef: undefined });
        mockRallar.rooms.refresh.mockResolvedValue({ rooms: [{ ...listed, name: 'Read after the leave' }], currentRoomId: undefined });
        await pressLeave();
        await endPresence();
        await endLeave('refused');

        expect(arena.current?.roomId).toBeUndefined();
        expect(arena.current?.error).toBeUndefined();
        expect(arena.current?.leaving).toBe(false);
        expect(arena.current?.rooms.map((room) => room.name)).toEqual(['Read after the leave']);
        expect(arenaRoomEntry.getState().status).toBe('idle');
    });

    it('is not entered by a refused leave when another arena had refused its player before', async () => {
        mockRallar.rooms.join.mockRejectedValueOnce(new Error('Group not found'));
        await act(async () => chooseByEntry('typo'));
        expect(arenaRoomEntry.getState().status).toBe('failed');

        await pressLeave();
        await endLeave('refused');

        expect(entries).toEqual(['arena-1']);
        expect(arenaRoomEntry.getState().status).toBe('idle');
    });

    it('is entered when its link was opened just before the leave of another', async () => {
        await act(async () => openLink('arena-2'));
        expect(arenaRoomEntry.getState().status).toBe('joining');

        await pressLeave();
        await endLeave('finished');

        expect(entries).toEqual(['arena-1', 'arena-2']);
        expect(inside).toBe('arena-2');
        expect(arenaRoomEntry.getState().status).toBe('entered');
    });

    it('is not entered when its player leaves it while they are still entering it', async () => {
        await act(async () => openLink('arena-1'));
        expect(arenaRoomEntry.getState().status).toBe('joining');

        await pressLeave();
        await endLeave('finished');

        expect(inside).toBeUndefined();
        expect(arenaRoomEntry.getState().status).toBe('idle');
    });

    it('is entered when its player presses Leave again after the first leave ran out of time', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        await pressLeave();
        await act(async () => openLink('arena-2'));
        await act(async () => vi.advanceTimersByTimeAsync(LEAVE_LIMIT_MS));
        expect(arenaRoomEntry.getState().status).toBe('joining');

        const secondLeave = Promise.withResolvers<void>();
        mockRallar.rooms.leave.mockReturnValueOnce(secondLeave.promise);
        await pressLeave();
        expect(arena.current?.leaving).toBe(true);
        await act(async () => vi.advanceTimersByTimeAsync(JOIN_PREPARATION_MS));
        await act(async () => secondLeave.resolve());

        expect(inside).toBe('arena-2');
        expect(arenaRoomEntry.getState().status).toBe('entered');
    });

    it.each(['finished', 'refused'] as const)('leaves its controls disabled until the leave is %s', async (outcome) => {
        expect(await readDisabledControls()).toEqual([]);

        await pressLeave();
        expect(await readDisabledControls()).toEqual(CONTROLS);

        await endLeave(outcome);
        expect(await readDisabledControls()).toEqual([]);
        expect(arena.current?.error).toBe(
            outcome === 'refused' ? 'The server did not confirm that you left the arena. Try again.' : undefined
        );
        expect(entries).toEqual(['arena-1']);
    });
});
