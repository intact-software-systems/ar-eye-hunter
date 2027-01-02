// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import { RECONNECT_EXHAUSTED_REASON } from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { beaconRoomName } from '../../../apps/rallar-party/beacon-protocol.ts';
import { beaconRulesId } from '../../../apps/rallar-party/public-description.ts';
import { BeaconSeat } from '../../../apps/rallar-party/src/beacon-seat.tsx';
import { ViewPushBrowser } from '../shared-web/api/view-push-browser.ts';
import { createWatchedRoom } from '../shared-web/rooms/move-list/match/simulated-match-list.ts';
import { BeaconBrowser, startBeaconClock, wait } from './beacon-page.ts';
import { RaceList } from './beacon-race-list.ts';

const page = vi.hoisted(() => ({ rallar: {} }));
vi.mock('@shared-web/browser/rallar.ts', () => page);

const named = createWatchedRoom(['guest-1', 'guest-2'], 6);
const room: GroupSnapshot = { ...named, group: { ...named.group, displayName: beaconRoomName('en') } };
const guest = { clientId: 'guest-1', sessionId: 'guest-1' };
const seat = { roomRef: room.group, sessionId: guest.sessionId, invitationSecret: undefined };

beforeEach(startBeaconClock);
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('keeps the race through an outage in which the page forgets its room, and returns to the room by itself', async () => {
    const clock = new BeaconBrowser();
    const live = new ViewPushBrowser(() => undefined);
    const lifecycle = new Set<(event: Partial<RallarWsLifecycleEvent>) => void>();
    let isOnline = true;
    let snapshot: GroupSnapshot | undefined = room;
    const unreachable = () => Promise.reject(new TypeError('Failed to fetch'));
    const join = vi.fn(async () => {
        snapshot = room;
        return room;
    });
    configureApiClient({ apiBaseUrl: '' });
    const list = { ...new RaceList(2).list, rulesId: beaconRulesId('en'), lastNumber: 0, result: null };
    vi.stubGlobal('fetch', () => isOnline ? Promise.resolve(Response.json({ list, moves: [] })) : unreachable());
    const { messages, ...browser } = clock.toRallar();
    Object.assign(page.rallar, {
        ...browser,
        session: () => guest,
        auth: { onChange: () => () => {} },
        deadlineAfter: (ms: number) => clock.now() + ms,
        start: () => isOnline ? Promise.resolve({ session: guest, connected: true }) : unreachable(),
        messages: { ...messages, ...live.messages },
        ws: {
            status: () => ({ isOpen: isOnline }),
            onLifecycle: (listener: (event: Partial<RallarWsLifecycleEvent>) => void) => {
                lifecycle.add(listener);
                return () => lifecycle.delete(listener);
            }
        },
        rooms: { ...live.rooms, session: () => ({ snapshot: () => snapshot }), join }
    });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(createElement(BeaconSeat, { seat, language: 'en' })));
    await wait(1_000);
    expect(container.textContent).toContain('Heat 1 / 5');
    const input = container.querySelector('input');

    isOnline = false;
    clock.isConnected = false;
    act(() => lifecycle.forEach((listener) => listener({ kind: 'disconnected', reason: RECONNECT_EXHAUSTED_REASON })));
    await wait(60_000);
    snapshot = undefined;
    act(() => live.showRoom(room));
    await wait(180_000);
    expect(container.textContent).toContain('Heat 1 / 5');
    expect(container.textContent).toContain('Connection lost. Trying again…');
    expect(join).not.toHaveBeenCalled();

    isOnline = true;
    clock.isConnected = true;
    await wait(10_000);
    expect(join).toHaveBeenCalledOnce();
    act(() => lifecycle.forEach((listener) => listener({ kind: 'open' })));
    await wait(10_000);
    expect(container.textContent).not.toContain('Connection lost');
    expect(container.textContent).toContain('Heat 1 / 5');
    expect(input).not.toBeNull();
    await act(async () => root.unmount());
    container.remove();
});
