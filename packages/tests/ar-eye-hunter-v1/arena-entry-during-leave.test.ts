// @vitest-environment happy-dom
import {
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    mockRallar,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { toRoomEntryUrl } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { RallarJoinRoomOptions } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { ArenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/arena-ui/arena-room-entry.tsx';
import { arenaRecentRooms, arenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-room-entry.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

/** How long the page prepares a join before it sends it; an entry that ended meanwhile sends none. */
const JOIN_PREPARATION_MS = 20;

describe('an arena chosen while its player is leaving one', () => {
    const arena = new ArenaRuntimeTestHarness();
    /** The arena the server has the player in. */
    let inside: string | undefined;
    let leave: PromiseWithResolvers<void>;

    beforeEach(async () => {
        arena.reset();
        inside = undefined;
        leave = Promise.withResolvers<void>();
        mockRallar.rooms.join.mockImplementation(join);
        mockRallar.rooms.quickJoin.mockImplementation(async () => ({
            status: 'joined',
            snapshot: await join({ ...arenaRoomRef, workspaceId: 'default' })
        }));
        mockRallar.rooms.leave.mockImplementationOnce(async () => {
            await leave.promise;
            inside = inside === 'arena-1' ? undefined : inside;
        });
        arenaRoomEntry.start();
        chooseByEntry('arena-1');
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await arenaRecentRooms.whenIdle();
        expect(inside).toBe('arena-1');
    });

    afterEach(async () => {
        leave.resolve();
        await arena.dispose();
        window.history.replaceState(null, '', '/');
    });

    async function join(room: GroupRef, options: RallarJoinRoomOptions = {}) {
        await new Promise((resolve) => setTimeout(resolve, JOIN_PREPARATION_MS));
        options.signal?.throwIfAborted();
        inside = room.groupId;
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
        await act(async () => root.render(createElement(ArenaRoomEntry, { arena: arena.current! })));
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
        { control: 'Watch', choose: () => act(async () => void arena.current?.watchRoom('arena-1')) },
        { control: 'the row in the room list', choose: () => act(async () => void arena.current?.joinRoom('arena-1')) },
        { control: 'Quick Join', choose: () => act(async () => void arena.current?.quickJoinArenaRoom()) }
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
        await act(async () => arenaRoomEntry.cancel());

        await endLeave('finished');

        expect(inside).toBeUndefined();
        expect(arenaRoomEntry.getState().status).toBe('idle');
    });

    it('is not entered when its player chooses another while it waits', async () => {
        const visited: string[] = [];
        mockRallar.rooms.join.mockImplementation(async (room: GroupRef, options: RallarJoinRoomOptions) => {
            const snapshot = await join(room, options);
            visited.push(room.groupId);
            return snapshot;
        });
        await pressLeave();
        await act(async () => openLink('arena-2'));
        await act(async () => openLink('arena-3'));

        await endLeave('finished');

        expect(visited).toEqual(['arena-3']);
        expect(inside).toBe('arena-3');
    });
});
