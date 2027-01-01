// @vitest-environment happy-dom
import { act, createElement, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';

import { RelicRoomEntry } from '../src/game/hud/relic-room-entry.tsx';
import type { RelicHuntersRuntime } from '../src/game/relic-hunters-runtime.ts';
import { createRuntime, RelicRuntimeBackend } from './relic-runtime-backend.ts';

const SUSPENDED = 'server-clock-ended: Browser page suspension invalidated its server clock.';
const DESTINATION = 'Room destination: room-1';
const STILL_TRYING = 'No connection to the room right now. Still trying to connect you…';
const NO_ANSWER = 'Could not enter the room. Check your connection and retry.';
const DENIED = 'Room entry was denied. Check that the room and invitation or code are still valid.';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; }).IS_REACT_ACT_ENVIRONMENT = true;

describe('what the entry panel tells a hunter whose page was cut off', () => {
    let backend: RelicRuntimeBackend;
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
        backend = new RelicRuntimeBackend();
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    /** The entry panel on the page's own runtime, as a player sees it after opening a link. */
    async function openEntryPanel(
        { intent, participation }: Pick<RallarRoomEntry.Destination, 'intent' | 'participation'> = { intent: 'join', participation: 'preserve' }
    ): Promise<EntryPanel> {
        backend.roomEntry.enter({
            intent,
            roomRef: { ...backend.roomScope, groupId: 'room-1' },
            joinCode: null,
            participation
        });
        const runtime = createRuntime(backend);
        const container = document.createElement('div');
        document.body.append(container);
        const root = createRoot(container);
        onTestFinished(async () => {
            await act(async () => root.unmount());
            container.remove();
        });
        let tellLongReconnect: (isLong: boolean) => void = () => undefined;
        function Panel() {
            const [longReconnect, setLongReconnect] = useState(false);
            tellLongReconnect = setLongReconnect;
            return createElement(RelicRoomEntry, {
                game: useSyncExternalStore(runtime.subscribe, runtime.getState),
                longReconnect
            });
        }
        await act(async () => root.render(createElement(Panel)));
        await act(async () => void runtime.start());
        return {
            phase: () => runtime.getState().connectionState,
            texts: () => [...container.firstElementChild!.children].filter(({ tagName }) => tagName === 'P').map((text) => text.textContent),
            announced: (role) => [...container.firstElementChild!.querySelectorAll(`:scope > [role="${role}"]`)].map((text) => text.textContent),
            reconnectSocketForLong: async () => await act(async () => tellLongReconnect(true)),
            press: async (name) => {
                const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name);
                if (!button) {
                    throw new Error(`Expected the ${name} button.`);
                }
                await act(async () => button.click());
            }
        };
    }

    async function cutOff(): Promise<void> {
        await act(async () => backend.disconnect(SUSPENDED));
    }

    async function pass(durationMs: number): Promise<void> {
        await act(async () => vi.advanceTimersByTimeAsync(durationMs));
    }

    it('that the page still tries, not that they could not enter, while every entry fails', async () => {
        const panel = await openEntryPanel();
        backend.enterRoom = () => Promise.reject(new TypeError('Failed to fetch'));
        await cutOff();
        await pass(60_000);
        expect(panel.phase()).toBe('rejoining');
        expect(panel.texts()).toEqual([DESTINATION, STILL_TRYING]);
        expect(panel.announced('status')).toEqual([STILL_TRYING]);
        expect(panel.announced('alert')).toEqual([]);
    });

    it('that the page still tries, not that they are in the room, until they are back in it', async () => {
        const panel = await openEntryPanel();
        expect(panel.texts()).toEqual(['Entered room-1.']);
        const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        await cutOff();
        await pass(60_000);
        expect(panel.phase()).toBe('rejoining');
        expect(panel.texts()).toEqual([STILL_TRYING]);

        const start = backend.start.bind(backend);
        backend.start = () => Promise.reject(new Error('Server unreachable'));
        online.mockReturnValue(true);
        await act(async () => void window.dispatchEvent(new Event('online')));
        await pass(60_000);
        expect(panel.phase()).toBe('rejoining');
        expect(panel.texts()).toEqual([DESTINATION, STILL_TRYING]);

        backend.start = start;
        await pass(10_000);
        expect(panel.phase()).toBe('ready');
        expect(panel.texts()).toEqual(['Entered room-1.']);
    });

    it('that the page still tries, not that it enters, while no server answers the entry', async () => {
        const panel = await openEntryPanel();
        backend.enterRoom = () => new Promise(() => {});
        await cutOff();
        expect(backend.roomEntry.getState().status).toBe('joining');
        expect(panel.texts()).toEqual([DESTINATION, STILL_TRYING]);
    });

    it('that the page still tries, not that it checks the expedition, when it was cut off before reading it', async () => {
        backend.fetchSnapshot = () => new Promise(() => {});
        const panel = await openEntryPanel();
        backend.start = () => Promise.reject(new Error('Server unreachable'));
        await cutOff();
        expect(backend.roomEntry.getState().status).toBe('pending');
        expect(panel.texts()).toEqual([DESTINATION, STILL_TRYING]);
    });

    it('that the room refused them, also when they pressed retry while the page still tries', async () => {
        const panel = await openEntryPanel();
        backend.enterRoom = () => Promise.reject(new TypeError('Failed to fetch'));
        await cutOff();
        backend.enterRoom = () => Promise.reject(new ApiHttpError('PUT', '/groups/room-1', 403, 'Refused'));
        await panel.press('Retry room entry');
        expect(panel.phase()).toBe('rejoining');
        expect(panel.texts()).toEqual([DESTINATION, DENIED]);

        await pass(10_000);
        expect(panel.phase()).toBe('connected');
        expect(panel.texts()).toEqual([DESTINATION, DENIED]);
        expect(panel.announced('alert')).toEqual([DENIED]);
    });

    it('nothing of a room once they cancelled the entry while the page still tries', async () => {
        const panel = await openEntryPanel();
        backend.enterRoom = () => Promise.reject(new TypeError('Failed to fetch'));
        await cutOff();
        await panel.press('Cancel room entry');
        expect(panel.phase()).toBe('rejoining');
        expect(panel.texts()).toEqual([]);
    });

    it('that the page still tries to let them watch the room they chose, before it was ever in it', async () => {
        backend.start = () => Promise.reject(new ApiHttpError('GET', '/time', 503, 'Down'));
        const panel = await openEntryPanel({ intent: 'join', participation: 'spectator' });
        expect(panel.phase()).toBe('rejoining');
        expect(backend.roomEntry.getState().status).toBe('pending');
        expect(panel.texts()).toEqual([DESTINATION, STILL_TRYING]);
    });

    it('that it enters the room while a connected page does', async () => {
        backend.enterRoom = () => new Promise(() => {});
        const panel = await openEntryPanel();
        expect(panel.texts()).toEqual([DESTINATION, 'Entering the expedition room…']);
    });

    it('nothing of a room while a page that only previews a session reconnects to the server', async () => {
        backend.setRooms({ rooms: [], shownRoom: undefined, members: [] });
        const panel = await openEntryPanel({ intent: 'preview-session', participation: 'preserve' });
        expect(panel.texts()).toEqual([DESTINATION]);
        backend.start = () => Promise.reject(new Error('Server unreachable'));
        await cutOff();
        expect(panel.phase()).toBe('rejoining');
        expect(panel.texts()).toEqual([DESTINATION]);
    });

    describe('while its socket still reconnects by itself', () => {
        it('that the page still tries, not that they are in the room', async () => {
            const panel = await openEntryPanel();
            await panel.reconnectSocketForLong();
            expect(panel.phase()).toBe('connected');
            expect(panel.texts()).toEqual([STILL_TRYING]);
        });

        it('why an entry failed, which the page does not try again by itself', async () => {
            backend.enterRoom = () => Promise.reject(new TypeError('Failed to fetch'));
            const panel = await openEntryPanel();
            await panel.reconnectSocketForLong();
            expect(panel.texts()).toEqual([DESTINATION, NO_ANSWER]);
            backend.enterRoom = () => Promise.reject(new ApiHttpError('PUT', '/groups/room-1', 403, 'Refused'));
            await panel.press('Retry room entry');
            expect(panel.texts()).toEqual([DESTINATION, DENIED]);
        });

        it('that its expedition could not be checked, with the button that checks it again', async () => {
            const fetchSnapshot = backend.fetchSnapshot;
            backend.fetchSnapshot = () => Promise.reject(new Error('Failed to load expedition: 503'));
            const panel = await openEntryPanel();
            await vi.waitFor(() => expect(panel.phase()).toBe('degraded'));
            await act(async () => backend.openLink('room-2'));
            await panel.reconnectSocketForLong();
            expect(backend.roomEntry.getState().status).toBe('pending');
            expect(panel.texts()).toEqual(['Room destination: room-2']);

            backend.fetchSnapshot = fetchSnapshot;
            await panel.press('Retry expedition state');
            await pass(0);
            expect(backend.roomEntry.getState()).toMatchObject({ status: 'entered', destination: { roomRef: { groupId: 'room-2' } } });
        });
    });
});

interface EntryPanel {
    phase(): RelicHuntersRuntime.Connection['connectionState'];
    /** What the panel itself says, without its form and its lists. */
    texts(): readonly (string | null)[];
    /** What a screen reader announces with the role. */
    announced(role: 'status' | 'alert'): readonly (string | null)[];
    /** The page's socket is closed for long while the platform reconnects it, as the page's status line tells. */
    reconnectSocketForLong(): Promise<void>;
    press(name: string): Promise<void>;
}
