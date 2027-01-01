// @vitest-environment happy-dom
import { act, createElement, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';

import { RelicRoomEntry } from '../src/game/hud/relic-room-entry.tsx';
import type { RelicHuntersRuntime } from '../src/game/relic-hunters-runtime.ts';
import { createRuntime, RelicRuntimeBackend } from './relic-runtime-backend.ts';

const SUSPENDED = 'server-clock-ended: Browser page suspension invalidated its server clock.';
const DESTINATION = 'Room destination: room-1';
const STILL_TRYING = 'No connection to the room right now. Still trying to connect you…';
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

    /** The entry panel on the page's own runtime, as a player sees it after opening the room's link. */
    async function openEntryPanel(): Promise<EntryPanel> {
        backend.openLink('room-1');
        const runtime = createRuntime(backend);
        const container = document.createElement('div');
        document.body.append(container);
        const root = createRoot(container);
        onTestFinished(async () => {
            await act(async () => root.unmount());
            container.remove();
        });
        function Panel() {
            return createElement(RelicRoomEntry, { game: useSyncExternalStore(runtime.subscribe, runtime.getState) });
        }
        await act(async () => root.render(createElement(Panel)));
        await act(async () => void runtime.start());
        return {
            phase: () => runtime.getState().connectionState,
            texts: () => [...container.firstElementChild!.children].filter(({ tagName }) => tagName === 'P').map((text) => text.textContent),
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
    });
});

interface EntryPanel {
    phase(): RelicHuntersRuntime.Connection['connectionState'];
    /** What the panel itself says, without its form and its lists. */
    texts(): readonly (string | null)[];
    press(name: string): Promise<void>;
}
