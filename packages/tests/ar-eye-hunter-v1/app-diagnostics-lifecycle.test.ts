// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createInitialArenaState, toArenaSnapshot } from '@ar-eye-hunter/simulation.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { startPageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { toRallarRoomSummary } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import type { GroupDirectoryEntry } from '@shared/api/group-directory/group-directory-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import App from '../../../apps/ar-eye-hunter-v1/src/app.tsx';
import { canStartArenaMatch } from '../../../apps/ar-eye-hunter-v1/src/arena-ui/arena-match-start.ts';
import type { ArenaPageClock } from '../../../apps/ar-eye-hunter-v1/src/game/arena-page-clock.ts';
import type { ArenaConnection, MatchDelivery } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-connection-contracts.ts';
import { ARENA_ROOM_SCOPE, arenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-room-entry.ts';
import { SwitchableWsStatus, WS_STATUS } from '../shared-react/disconnection/switchable-ws-status.ts';
import { createBrowserTestStorage } from '../shared-test/browser-test-storage.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import {
    createSignallingPageReload,
    startQuietPageReloadAtSafePoint
} from '../shared-web/page-reload/page-reload-fixtures.ts';
import { TRUE_DEVICE_CLOCK } from './page-clock-fixture.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; }).IS_REACT_ACT_ENVIRONMENT = true;

const mockArena = vi.hoisted(() => ({
    current: undefined as ArenaConnection | undefined,
    refreshDiagnostics: vi.fn(() => Promise.resolve())
}));

vi.mock('../../../apps/ar-eye-hunter-v1/src/game/babylon-arena.tsx', () => ({
    BabylonArena: () => createElement('div', { 'data-testid': 'arena-scene' })
}));

vi.mock('../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/use-rallar-arena.ts', () => ({
    useRallarArena: () => mockArena.current
}));

const STILL_TRYING = 'No connection to the room right now. Still trying to connect you…';

/** This page directs its room, and its director heartbeat is fresh. */
const HOSTING = {
    role: 'director',
    state: 'fresh',
    isDirector: true,
    isFresh: true,
    active: true,
    freshness: 'fresh',
    nowEpochMs: 1000
} as const;

function createWrongDeviceClock(deviceAheadMs: number): ArenaPageClock {
    return { ...TRUE_DEVICE_CLOCK, nowMatchEpochMs: () => Date.now() - deviceAheadMs };
}

describe('AR Eye Hunter diagnostics lifecycle', () => {
    let root: Root | undefined;
    let container: HTMLDivElement;

    beforeEach(() => {
        vi.stubGlobal('localStorage', createBrowserTestStorage());
        vi.stubGlobal('sessionStorage', createBrowserTestStorage());
        vi.useFakeTimers();
        mockArena.refreshDiagnostics.mockClear();
        mockArena.current = createArenaConnection({ networkEnabled: true });
        container = document.createElement('div');
        document.body.append(container);
    });

    afterEach(async () => {
        if (root) {
            await act(async () => root?.unmount());
        }
        root = undefined;
        container.remove();
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('keeps the spectator role in the status strip with Stats closed', async () => {
        mockArena.current = createArenaConnection({ spectating: true });
        root = createRoot(container);
        await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK })));
        const status = container.querySelector('[aria-label="Arena status"]');
        expect(status?.querySelector('[data-stat="Arena"] strong')?.textContent).toBe('Watching');
        expect(status?.querySelector('[data-stat="Match"] strong')?.textContent).toBeTruthy();
    });

    it('says on its link chip and over its running arena that a socket closed for 7 s reconnects, and changes nothing else outside its entry panel', async () => {
        const ws = await renderAppWithSocket();
        const before = readScreenWithoutLinkState();
        await act(async () => ws.publish(WS_STATUS.dropped));
        await passTime(6_999);
        expect(readLinkChip()).toEqual({ label: 'solo', tone: 'live' });
        expect(container.querySelector('.arena-blocker')).toBeNull();

        await passTime(1);
        expect(readLinkChip()).toEqual({ label: 'Rejoining arena...', tone: 'rejoining' });
        expect(container.querySelector('.arena-blocker')?.textContent).toBe('Reconnecting...');
        expect(readScreenWithoutLinkState()).toBe(before);

        await act(async () => ws.publish(WS_STATUS.open));
        expect(readLinkChip()).toEqual({ label: 'solo', tone: 'live' });
        expect(container.querySelector('.arena-blocker')).toBeNull();
    });

    it('keeps the chip of a page in no arena while its socket reconnects', async () => {
        mockArena.current = createArenaConnection({ roomId: undefined });
        const ws = await renderAppWithSocket();
        await act(async () => ws.publish(WS_STATUS.dropped));
        await passTime(60_000);

        expect(readLinkChip()).toEqual({ label: 'solo', tone: 'live' });
    });

    it('says in its entry panel, from the moment its link chip does, that it is still trying while its socket reconnects', async () => {
        await chooseArena('join');
        const ws = await renderAppWithSocket();
        expect(readEntryPanel()).toEqual(['Entered arena-1.']);
        await act(async () => ws.publish(WS_STATUS.dropped));
        await passTime(6_999);
        expect(readEntryPanel()).toEqual(['Entered arena-1.']);

        await passTime(1);
        expect(readLinkChip().label).toBe('Rejoining arena...');
        expect(readEntryPanel()).toEqual([STILL_TRYING]);

        await act(async () => ws.publish(WS_STATUS.open));
        expect(readEntryPanel()).toEqual(['Entered arena-1.']);
    });

    it('goes on saying in its entry panel that its player is in the arena after a drop shorter than 7 s', async () => {
        await chooseArena('join');
        const ws = await renderAppWithSocket();
        await act(async () => ws.publish(WS_STATUS.dropped));
        await passTime(6_999);
        await act(async () => ws.publish(WS_STATUS.open));
        await passTime(60_000);

        expect(readEntryPanel()).toEqual(['Entered arena-1.']);
    });

    it.each([
        {
            entry: 'a failed entry, which the page does not try again by itself,',
            failure: new TypeError('Failed to fetch'),
            told: 'Could not enter the room. Check your connection and retry.'
        },
        {
            entry: 'a refusal',
            failure: new ApiHttpError('PUT', '/groups/arena-1', 403, 'Refused'),
            told: 'Room entry was denied. Check that the room and invitation or code are still valid.'
        }
    ])('keeps $entry and its retry button while its socket reconnects', async ({ failure, told }) => {
        await chooseArena('join', failure);
        const ws = await renderAppWithSocket();
        await act(async () => ws.publish(WS_STATUS.dropped));
        await passTime(7_000);

        expect(readLinkChip().label).toBe('Rejoining arena...');
        expect(readEntryPanel()).toEqual(['Room destination: arena-1', told]);
        expect(findButton('Retry room entry').disabled).toBe(false);
    });

    it('says nothing of a room in its entry panel while its socket reconnects and its player previews a session', async () => {
        await chooseArena('preview-session');
        const ws = await renderAppWithSocket();
        await act(async () => ws.publish(WS_STATUS.dropped));
        await passTime(7_000);

        expect(readLinkChip().label).toBe('Rejoining arena...');
        expect(readEntryPanel()).toEqual(['Room destination: arena-1']);
    });

    it.each([10_000, -10_000])('counts the match down by the server while its device is %d ms ahead', async (deviceAheadMs) => {
        const clock = createWrongDeviceClock(deviceAheadMs);
        const serverEpochMs = clock.nowMatchEpochMs();
        const state = createInitialArenaState(44, serverEpochMs);
        mockArena.current = createArenaConnection({
            arenaSnapshot: {
                ...toArenaSnapshot(state, 'arena-1', serverEpochMs),
                match: {
                    matchId: 'match-1',
                    status: 'active',
                    enrollment: 'open',
                    durationMs: 60_000,
                    directorSessionId: 'director',
                    startedAtEpochMs: serverEpochMs,
                    endsAtEpochMs: serverEpochMs + 60_000,
                    baseline: {}
                }
            }
        });
        root = createRoot(container);
        await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock })));
        expect(container.querySelector('[data-stat="Match"] strong')?.textContent).toBe('1:00');
        await act(async () => void vi.advanceTimersByTime(20_000));
        expect(container.querySelector('[data-stat="Match"] strong')?.textContent).toBe('0:40');
    });

    it('ages the director\'s heartbeat by the server and the ticket cooldown by the device that dated it', async () => {
        const clock = createWrongDeviceClock(10_000);
        mockArena.current = createArenaConnection({
            directorStatus: { ...HOSTING, lastHeartbeatAtEpochMs: clock.nowMatchEpochMs() - 2_000 },
            transportDiagnostics: {
                realtimeHealth: [],
                wsTicketBackoff: {
                    status: 'cooldown',
                    retryAtEpochMs: clock.nowDeviceEpochMs() + 3_000,
                    lastStatus: 429,
                    lastFailureAtEpochMs: clock.nowDeviceEpochMs(),
                    reason: 'Too many tickets.'
                }
            }
        });
        root = createRoot(container);
        await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock })));
        await act(async () => findButton('Diag').click());
        expect(readDiagnostic('Heartbeat')).toBe('2000 ms ago');
        expect(readDiagnostic('WS ticket')).toBe('cooldown 3000ms');
    });

    it.each([
        { refusals: {}, label: 'none' },
        { refusals: { 'missed-player': 2, 'stale-hit': 3 }, label: 'missed-player 2, stale-hit 3' }
    ])('shows the hits this page refused as $label, and copies them with the diagnostics', async ({ refusals, label }) => {
        mockArena.current = createArenaConnection({ playerHitRefusals: refusals });
        root = createRoot(container);
        await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK })));
        await act(async () => findButton('Diag').click());
        expect(readDiagnostic('Hits refused here')).toBe(label);
        expect(JSON.parse(container.querySelector('.diagnostics-json pre')!.textContent!).playerHitRefusals).toEqual(refusals);
    });

    it('shows the host\'s waiting start in the status strip', async () => {
        mockArena.current = createArenaConnection({ matchStart: { status: 'starting' } });
        root = createRoot(container);
        await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK })));
        expect(container.querySelector('[data-stat="Match"] strong')?.textContent).toBe('Starting…');
    });

    it('shows a refused start outside Ops while Ops is closed, and in Ops alone once it is open', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        mockArena.current = createArenaConnection({ matchStart: { status: 'refused', refusal: { reason: 'server-unconfirmed' } } });
        root = createRoot(container);
        await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK })));
        const readTexts = (scope: string) => [...container.querySelectorAll(`${scope}[role="alert"]`)].map((line) => line.textContent);
        const refusal = 'The match did not start: the server did not confirm it. Start it again.';
        expect(readTexts('.presence-toasts ')).toEqual([refusal]);

        await act(async () => findButton('Ops').click());
        expect(readTexts('')).toEqual([refusal]);
        expect(readTexts('.match-panel ')).toEqual([refusal]);
    });

    it('opens Ops once at the text beside the sign-in form that says why the player is signed out', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        const brought: [text: string | null, operations: string | undefined][] = [];
        vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
            brought.push([this.textContent, container.querySelector('main')?.dataset.operations]);
        });
        const page = createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK });
        root = createRoot(container);
        await act(async () => root?.render(page));
        const isOpen = () => container.querySelector('main')?.dataset.operations === 'open';
        const signOut = async (error: string | undefined) => {
            mockArena.current = createArenaConnection({ connectionState: 'signed-out', session: undefined, error });
            await act(async () => root?.render(createElement(App, { ...page.props })));
        };
        await signOut(undefined);
        expect(isOpen()).toBe(false);

        await signOut('Your session has ended. Sign in to continue.');
        expect(isOpen()).toBe(true);
        expect(brought).toEqual([['Your session has ended. Sign in to continue.', 'open']]);

        await act(async () => findButton('Close Ops').click());
        await signOut('Your session has ended. Sign in to continue.');
        expect(isOpen()).toBe(false);
    });

    it('announces an error once, and not again when the page draws again', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        const page = createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK });
        root = createRoot(container);
        const draw = async () => {
            mockArena.current = createArenaConnection({
                connectionState: 'signed-out',
                session: undefined,
                error: 'Wrong username or password.'
            });
            await act(async () => root?.render(createElement(App, { ...page.props })));
        };
        await draw();
        const alerts = [...container.querySelectorAll('[role="alert"]')];
        expect(alerts.map((alert) => alert.textContent)).toEqual(['Wrong username or password.']);

        const changes = new MutationObserver(() => {});
        changes.observe(alerts[0]!, { childList: true, characterData: true, subtree: true });
        await draw();
        expect([...container.querySelectorAll('[role="alert"]')]).toEqual(alerts);
        expect(changes.takeRecords()).toEqual([]);
    });

    it('lets the host dismiss a refused start outside Ops', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        let dismissed = false;
        mockArena.current = createArenaConnection({
            matchStart: { status: 'refused', refusal: { reason: 'interrupted' } },
            dismissMatchStartRefusal: () => {
                dismissed = true;
            }
        });
        root = createRoot(container);
        await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK })));
        await act(async () => container.querySelector<HTMLElement>('.presence-toasts [role="alert"]')?.click());

        expect(dismissed).toBe(true);
    });

    it.each<{ off: string; change: Partial<ArenaConnection>; }>([
        { off: 'it is not connected', change: { connectionState: 'rejoining' } },
        { off: 'the arena belongs to a tournament', change: { tournament: { mode: 'tournament' } as ArenaConnection['tournament'] } },
        { off: 'the player watches', change: { spectating: true } },
        { off: 'another page directs', change: { directorStatus: { ...HOSTING, isDirector: false } } },
        { off: 'its own director heartbeat is stale', change: { directorStatus: { ...HOSTING, isFresh: false } } },
        { off: 'a start already waits', change: { matchStart: { status: 'starting' } } }
    ])('keeps the start buttons off while $off', ({ change }) => {
        const host = createArenaConnection({ connectionState: 'connected', directorStatus: HOSTING });
        expect(canStartArenaMatch(host)).toBe(true);
        expect(canStartArenaMatch({ ...host, ...change })).toBe(false);
    });

    it('stops diagnostics polling when the arena network is disabled', async () => {
        root = createRoot(container);
        await act(async () => {
            root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK }));
        });

        await act(async () => {
            findButton('Diag').click();
        });

        expect(mockArena.refreshDiagnostics).toHaveBeenCalledTimes(1);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(4_000);
        });

        expect(mockArena.refreshDiagnostics).toHaveBeenCalledTimes(2);

        mockArena.current = createArenaConnection({
            connectionState: 'signed-out',
            networkEnabled: false,
            logoutQuiesced: true,
            roomId: undefined,
            session: undefined
        });
        await act(async () => {
            root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK }));
        });

        await act(async () => {
            await vi.advanceTimersByTimeAsync(4_000);
        });

        expect(mockArena.refreshDiagnostics).toHaveBeenCalledTimes(2);
    });

    it.each(['idle', 'loading', 'ready', 'error'] as const)('shows empty-lobby guidance only after a ready directory, currently %s', async (status) => {
        mockArena.current = createArenaConnection({
            rooms: [],
            openRoomsStatus: status,
            openRoomsError: status === 'error' ? 'unavailable' : undefined
        });
        root = createRoot(container);
        await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK })));
        const operations = container.querySelector('[aria-label="Arena operations"]');
        expect(operations?.textContent?.includes('Create an arena or join from another browser session.')).toBe(status === 'ready');
        expect(operations?.textContent?.includes('Loading open arenas…')).toBe(status === 'loading');
        expect(operations?.textContent?.includes('Could not load open arenas')).toBe(status === 'error');
    });

    it.each(['error', 'loading'] as const)('labels retained directory rows during %s and treats capacity as a request-time admission check', async (status) => {
        const openRoom: GroupDirectoryEntry = {
            groupRef: { applicationId: 'ar-eye-hunter', workspaceId: 'default', groupId: 'open' },
            displayName: 'AR Eye Hunter Arena: Available',
            kind: 'room',
            joinMode: 'open',
            memberCount: 1,
            onlineMemberCount: 1,
            playerCount: 1,
            onlinePlayerCount: 1,
            spectatorCount: 0,
            maxSpectators: 16,
            maxMembers: 2,
            isFull: false,
            lifecycleState: 'forming',
            peerRttMs: null
        };
        mockArena.current = createArenaConnection({
            rooms: [],
            openRoomsStatus: status,
            openRoomsError: status === 'error' ? 'unavailable' : undefined,
            openRooms: [openRoom, {
                ...openRoom,
                groupRef: { ...openRoom.groupRef, groupId: 'full' },
                displayName: 'AR Eye Hunter Arena: Full',
                memberCount: 2,
                isFull: true
            }]
        });
        root = createRoot(container);
        await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK })));
        const operations = container.querySelector('[aria-label="Arena operations"]');
        expect(operations?.textContent).toContain('Last loaded arenas — refresh to check availability.');
        const rows = [...(operations?.querySelectorAll<HTMLButtonElement>('.room-row') ?? [])];
        expect(rows[0].textContent).toContain('Request to join');
        expect(rows[0].disabled).toBe(false);
        expect(rows[1].textContent).toContain('Full');
        expect(rows[1].disabled).toBe(true);
    });

    it.each(
        [
            { state: 'pending', evidence: 'queued', reason: undefined, label: 'pending (queued)' },
            { state: 'confirmed', evidence: 'transport-accepted', reason: undefined, label: 'transport accepted (hop)' },
            { state: 'confirmed', evidence: 'acknowledged', reason: undefined, label: 'acknowledged (hop)' },
            { state: 'failed', evidence: 'rejected', reason: 'membership denied', label: 'failed: membership denied' },
            { state: 'unobservable', evidence: 'unobservable', reason: undefined, label: 'observation lost' },
            { state: 'expired', evidence: 'expired', reason: 'deadline elapsed', label: 'expired: deadline elapsed' },
            { state: 'superseded', evidence: 'superseded', reason: 'newer report', label: 'superseded: newer report' },
            { state: 'cancelled', evidence: 'cancelled', reason: undefined, label: 'cancelled' }
        ] as const
    )('shows capability delivery $state with its evidence beside the appointment', async ({ state, evidence, reason, label }) => {
        mockArena.current = createArenaConnection({
            directorAttempt: {
                source: 'manual',
                status: 'succeeded',
                resultStatus: 'appointed',
                startedAtEpochMs: 1,
                finishedAtEpochMs: 2,
                durationMs: 1,
                reason: undefined,
                capabilityDelivery: { state, evidence, reason }
            }
        });
        root = createRoot(container);
        await act(async () => {
            root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK }));
        });
        await act(async () => {
            findButton('Diag').click();
        });
        const diagnostics = container.querySelector('aside[aria-label="Arena diagnostics"]');
        const delivery = [...(diagnostics?.querySelectorAll('.diagnostics-row') ?? [])]
            .find((row) => row.querySelector('span')?.textContent === 'Capability delivery');
        expect(delivery?.querySelector('strong')?.textContent).toBe(label);
        expect(diagnostics?.textContent).toContain('manual succeeded');
        expect(diagnostics?.querySelector('pre')?.textContent).toContain('"capabilityDelivery"');
    });

    it.each(
        [
            { delivery: undefined, label: 'no match output' },
            { delivery: createMatchDelivery({ state: 'queued', receiptMode: undefined, expected: [], confirmed: [] }), label: 'pending (queued)' },
            { delivery: createMatchDelivery({ state: 'queued', receiptMode: 'receiver', expected: ['b', 'c'], confirmed: [] }), label: 'waiting for 2 of 2' },
            {
                delivery: createMatchDelivery({ state: 'queued', receiptMode: 'receiver', expected: ['b', 'c'], confirmed: ['b'] }),
                label: 'waiting for 1 of 2'
            },
            {
                delivery: createMatchDelivery({ state: 'acknowledged', receiptMode: 'receiver', expected: ['b', 'c'], confirmed: ['b', 'c'] }),
                label: 'acknowledged by all 2'
            },
            { delivery: createMatchDelivery({ state: 'acknowledged', receiptMode: 'receiver', expected: [], confirmed: [] }), label: 'acknowledged by all 0' },
            {
                delivery: createMatchDelivery({ state: 'expired', receiptMode: 'receiver', expected: ['b', 'c'], confirmed: ['b'] }),
                label: 'expired with 1 of 2 confirmed'
            },
            {
                delivery: createMatchDelivery({ state: 'rejected', receiptMode: undefined, expected: [], confirmed: [], reason: 'membership denied' }),
                label: 'rejected: membership denied'
            }
        ] as const
    )('shows match delivery as $label from the logical receipt', async ({ delivery, label }) => {
        mockArena.current = createArenaConnection({ matchDelivery: delivery });
        root = createRoot(container);
        await act(async () => {
            root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK }));
        });
        await act(async () => {
            findButton('Diag').click();
        });
        const diagnostics = container.querySelector('aside[aria-label="Arena diagnostics"]');
        const row = [...(diagnostics?.querySelectorAll('.diagnostics-row') ?? [])]
            .find((item) => item.querySelector('span')?.textContent === 'Match delivery');
        expect(row?.querySelector('strong')?.textContent).toBe(label);
        expect(diagnostics?.querySelector('pre')?.textContent?.includes('"matchDelivery"')).toBe(delivery !== undefined);
    });

    it('reports a rejected clipboard write and releases a pending copy when the drawer closes', async () => {
        const pendingCopy = Promise.withResolvers<void>();
        const writeText = vi.fn<(text: string) => Promise<void>>()
            .mockRejectedValueOnce(new Error('Clipboard permission denied'))
            .mockReturnValueOnce(pendingCopy.promise);
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        root = createRoot(container);
        await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK })));
        await act(async () => findButton('Diag').click());
        await act(async () => findButton('Copy JSON').click());
        expect(findButton('Copy failed')).toBeDefined();
        expect(JSON.parse(writeText.mock.calls[0][0]).directorAttempt).toEqual({ status: 'idle' });
        await act(async () => findButton('Copy failed').click());
        await act(async () => findButton('Close').click());
        const timersAfterClose = vi.getTimerCount();
        await act(async () => pendingCopy.resolve());
        expect(vi.getTimerCount()).toBe(timersAfterClose);
        await act(async () => findButton('Diag').click());
        expect(findButton('Copy JSON')).toBeDefined();
    });

    /** The page's own room entry, as it stands once its player chose the arena and the server answered. */
    async function chooseArena(intent: 'join' | 'preview-session', failure?: Error): Promise<void> {
        const session = vi.spyOn(rallar, 'session').mockReturnValue(mockArena.current?.session);
        const join = vi.spyOn(rallar.rooms, 'join');
        if (failure) {
            join.mockRejectedValue(failure);
        }
        else {
            join.mockResolvedValue(createArenaRoomSnapshot());
        }
        onTestFinished(() => {
            arenaRoomEntry.cancel();
            arenaRoomEntry.stop();
        });
        arenaRoomEntry.start();
        arenaRoomEntry.enter({
            intent,
            roomRef: { ...ARENA_ROOM_SCOPE, groupId: 'arena-1' },
            joinCode: null,
            participation: 'preserve'
        });
        await arenaRoomEntry.resume();
        // The page's other panels would read from the server with it.
        session.mockRestore();
    }

    /** What the entry panel itself says, without its form and its lists. */
    function readEntryPanel(): readonly (string | null)[] {
        return [...container.querySelectorAll('[aria-label="Shared room entry"] > p')].map((text) => text.textContent);
    }

    /** The app over a page whose socket the test drops and reopens. */
    async function renderAppWithSocket(): Promise<SwitchableWsStatus> {
        const ws = new SwitchableWsStatus(WS_STATUS.open);
        const onStatus = vi.spyOn(rallar.ws, 'onStatus').mockImplementation(ws.onStatus);
        onTestFinished(() => onStatus.mockRestore());
        root = createRoot(container);
        await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK })));
        return ws;
    }

    async function passTime(ms: number): Promise<void> {
        await act(async () => {
            await vi.advanceTimersByTimeAsync(ms);
        });
    }

    function readLinkChip() {
        const chip = container.querySelector<HTMLElement>('.squad-link');
        return { label: chip?.querySelector('strong')?.textContent, tone: chip?.dataset.tone };
    }

    function readScreenWithoutLinkState(): string {
        const screen = container.cloneNode(true) as HTMLElement;
        screen.querySelector('.squad-link')?.remove();
        screen.querySelector('.arena-blocker')?.remove();
        return screen.innerHTML;
    }

    function readDiagnostic(label: string): string | null | undefined {
        return [...container.querySelectorAll('.diagnostics-row')]
            .find((row) => row.querySelector('span')?.textContent === label)?.querySelector('strong')?.textContent;
    }

    function findButton(label: string): HTMLButtonElement {
        const button = [...container.querySelectorAll('button')]
            .find((item) => item.textContent === label);
        expect(button).toBeInstanceOf(HTMLButtonElement);
        return button as HTMLButtonElement;
    }
});

describe('AR Eye Hunter page reload', () => {
    let root: Root | undefined;
    let container: HTMLDivElement;

    beforeEach(() => {
        vi.stubGlobal('localStorage', createBrowserTestStorage());
        vi.stubGlobal('sessionStorage', createBrowserTestStorage());
        container = document.createElement('div');
        document.body.append(container);
    });

    afterEach(async () => {
        await act(async () => root?.unmount());
        root = undefined;
        container.remove();
        vi.unstubAllGlobals();
    });

    /** The app on a page the test signals out of date, rendered with each arena it is given. */
    function openSignalledApp() {
        const facade = createSignallingPageReload();
        const reload = vi.fn<() => void>();
        const pageReload = startPageReloadAtSafePoint({ pageReload: facade, reload, tabStorage: sessionStorage });
        root = createRoot(container);
        return {
            reload,
            signal: () => facade.signal(),
            render: async (arena: ArenaConnection) => {
                mockArena.current = arena;
                await act(async () => root?.render(createElement(App, { pageReload, clock: TRUE_DEVICE_CLOCK })));
            }
        };
    }
    const director = { ...arenaConnectionDefaults.directorStatus, isDirector: true };
    const tournament = { ...arenaConnectionDefaults.tournament, mode: 'tournament' as const };

    async function returnToBracket() {
        const bracket = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Return to tournament bracket');
        await act(async () => bracket?.click());
    }

    /**
     * The app as a reload opens it again in the same tab, no longer signalled: a signalled reload if the page before
     * reloaded on its signal, else a reload by hand.
     */
    async function reopenApp(arena: ArenaConnection) {
        await act(async () => root?.unmount());
        root = createRoot(container);
        mockArena.current = arena;
        const pageReload = startQuietPageReloadAtSafePoint(sessionStorage);
        await act(async () => root?.render(createElement(App, { pageReload, clock: TRUE_DEVICE_CLOCK })));
    }

    it('reloads a signalled director between matches, never during one', async () => {
        const app = openSignalledApp();
        await app.render(createArenaConnection({ arenaSnapshot: toArenaSnapshotWithMatch('active'), directorStatus: director }));

        app.signal();
        expect(app.reload).not.toHaveBeenCalled();

        await app.render(createArenaConnection({ arenaSnapshot: toArenaSnapshotWithMatch(undefined), directorStatus: director }));
        expect(app.reload).toHaveBeenCalledTimes(1);
    });

    it.each(['replaced', 'rejoin-failed', 'rejoining'] as const)('does not reload a signalled tab that is %s', async (connectionState) => {
        const app = openSignalledApp();
        await app.render(createArenaConnection({ connectionState, roomId: undefined, networkEnabled: false }));

        app.signal();
        expect(app.reload).not.toHaveBeenCalled();

        await app.render(createArenaConnection());
        expect(app.reload).toHaveBeenCalledTimes(1);
    });

    it('keeps a signalled page on its match result until its player returns to the tournament bracket', async () => {
        const app = openSignalledApp();
        await app.render(createArenaConnection({ arenaSnapshot: toArenaSnapshotWithMatch('complete'), tournament }));

        app.signal();
        expect(app.reload).not.toHaveBeenCalled();

        await returnToBracket();
        expect(app.reload).toHaveBeenCalledTimes(1);
    });

    it('shows the result again when its player reloads the tournament bracket by hand', async () => {
        const completed = createArenaConnection({ arenaSnapshot: toArenaSnapshotWithMatch('complete'), tournament });
        const app = openSignalledApp();
        await app.render(completed);
        await returnToBracket();
        expect(container.querySelector('[aria-label="Match results"]')).toBeNull();

        await reopenApp(completed);

        expect(container.querySelector('[aria-label="Match results"]')).not.toBeNull();
    });

    it('opens the page a signalled return to the tournament bracket reloads without the result its player left', async () => {
        const completed = createArenaConnection({ arenaSnapshot: toArenaSnapshotWithMatch('complete'), tournament });
        const app = openSignalledApp();
        await app.render(completed);
        app.signal();
        await returnToBracket();

        await reopenApp(completed);

        expect(container.querySelector('[aria-label="Match results"]')).toBeNull();
    });

    it('opens the page a signal reloads at the tournament bracket without the result its player left', async () => {
        const completed = createArenaConnection({ arenaSnapshot: toArenaSnapshotWithMatch('complete'), tournament });
        const app = openSignalledApp();
        await app.render(completed);
        await returnToBracket();

        app.signal();
        await reopenApp(completed);

        expect(container.querySelector('[aria-label="Match results"]')).toBeNull();
    });

    it('shows the result again when its player reloads by hand after a signalled reload', async () => {
        const completed = createArenaConnection({ arenaSnapshot: toArenaSnapshotWithMatch('complete'), tournament });
        const app = openSignalledApp();
        await app.render(completed);
        app.signal();
        await returnToBracket();
        await reopenApp(completed);
        expect(container.querySelector('[aria-label="Match results"]')).toBeNull();

        await reopenApp(completed);

        expect(container.querySelector('[aria-label="Match results"]')).not.toBeNull();
    });

    it('shows a later result on the page a signal reloaded after its player returned from an earlier one', async () => {
        const app = openSignalledApp();
        await app.render(createArenaConnection({ arenaSnapshot: toArenaSnapshotWithMatch('complete'), tournament }));
        app.signal();
        await returnToBracket();
        expect(app.reload).toHaveBeenCalledTimes(1);

        await reopenApp(createArenaConnection({ arenaSnapshot: toArenaSnapshotWithMatch('complete', 'match-2'), tournament }));

        expect(container.querySelector('[aria-label="Match results"]')).not.toBeNull();
    });

    it('shows the result again in a tab that cannot read what its player returned from', async () => {
        const completed = createArenaConnection({ arenaSnapshot: toArenaSnapshotWithMatch('complete'), tournament });
        const app = openSignalledApp();
        await app.render(completed);
        app.signal();
        await returnToBracket();

        vi.stubGlobal('sessionStorage', {
            ...createBrowserTestStorage(),
            getItem: () => {
                throw new Error('The tab refuses its storage');
            }
        });
        await reopenApp(completed);

        expect(container.querySelector('[aria-label="Match results"]')).not.toBeNull();
    });
});

function toArenaSnapshotWithMatch(
    status: 'active' | 'complete' | undefined,
    matchId = 'match-1'
): ArenaConnection['arenaSnapshot'] {
    const state = createInitialArenaState(7, 1_000);
    return toArenaSnapshot(
        {
            ...state,
            match: status && {
                matchId,
                status,
                enrollment: 'confirmed',
                durationMs: 60_000,
                directorSessionId: 'session-2',
                startedAtEpochMs: 1_000,
                endsAtEpochMs: 61_000,
                baseline: {}
            }
        },
        'arena-1',
        2_000
    );
}

interface MatchDeliveryFixtureInput {
    readonly state: MatchDelivery['state'];
    readonly receiptMode: MatchDelivery['receiptMode'];
    readonly expected: readonly string[];
    readonly confirmed: readonly string[];
    readonly reason?: string;
}

function createMatchDelivery(input: MatchDeliveryFixtureInput): MatchDelivery {
    return {
        output: 'director-match-ended',
        state: input.state,
        receiptMode: input.receiptMode,
        expectedRecipientPeerIds: input.expected,
        confirmedRecipientPeerIds: input.confirmed,
        reason: input.reason
    };
}

function createArenaRoomSnapshot(): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({
        applicationId: 'ar-eye-hunter',
        workspaceId: 'default',
        groupId: 'arena-1',
        sessionIds: ['hunter-1']
    });
    return {
        ...snapshot,
        group: { ...snapshot.group, displayName: 'Arena: Vector Circuit' }
    };
}

const arenaConnectionDefaults: Omit<ArenaConnection, 'session' | 'rooms' | 'connectionState' | 'error' | 'roomId'> = {
    leaving: false,
    tournament: { enabled: false, owner: null, mode: 'casual', snapshot: null, error: null },
    openRooms: [],
    openRoomsStatus: 'idle',
    openRoomsError: undefined,
    directoryOrder: 'online-members',
    directorStatus: {
        role: 'none',
        state: 'none',
        isDirector: false,
        isFresh: false,
        active: false,
        freshness: 'none',
        nowEpochMs: 1000
    },
    rtcLanes: [],
    directorAttempt: { status: 'idle' },
    matchDelivery: undefined,
    gameDiagnostics: undefined,
    transportDiagnostics: {
        realtimeHealth: [],
        ws: {
            connectState: 'connected',
            readyState: 'open',
            isOpen: true,
            reconnecting: false,
            reconnectEnabled: true,
            reconnectAttempts: 0,
            maxReconnectAttempts: 5,
            reconnectExhausted: false
        }
    },
    httpDiagnostics: {
        apiConfig: { status: 'idle' },
        ice: { status: 'idle' }
    },
    playerHitRefusals: {},
    linkState: {
        label: 'solo',
        tone: 'live',
        detail: 'Solo systems hot.',
        playerCount: 0,
        actionNeeded: false
    },
    presenceNotices: [],
    authStorageKind: 'session',
    authGeneration: 1,
    networkEnabled: true,
    spectating: false,
    logoutQuiesced: false,
    aiStatus: 'idle',
    aiError: undefined,
    activeEvent: undefined,
    arenaSnapshot: undefined,
    remoteEvents: [],
    remotePlayers: new Map(),
    remoteShots: [],
    remotePlayerHits: [],
    pickupAcceptances: [],
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    reconnect: vi.fn(),
    refreshRooms: vi.fn(),
    changeDirectoryOrder: vi.fn(),
    createArenaRoom: vi.fn(),
    quickJoinArenaRoom: vi.fn(),
    joinRoom: vi.fn(),
    watchRoom: vi.fn(),
    joinAsPlayer: vi.fn(),
    leaveRoom: vi.fn(),
    closeResults: vi.fn(),
    appointSelfAsDirector: vi.fn(),
    handOverDirector: vi.fn(),
    refreshDiagnostics: mockArena.refreshDiagnostics,
    requestArenaSync: vi.fn(),
    dismissPresenceNotice: vi.fn(),
    dismissMatchStartRefusal: vi.fn(),
    sendPose: vi.fn(),
    sendShot: vi.fn(),
    sendPlayerHit: vi.fn(),
    sendPickupIntent: vi.fn(),
    startArenaMatch: vi.fn(),
    setRematchReady: vi.fn(),
    startRematch: vi.fn(),
    setRematchDuration: vi.fn(),
    matchStart: { status: 'idle' },
    getArenaSnapshot: () => undefined,
    publishArenaSnapshot: vi.fn()
};

function createArenaConnection(
    overrides: Partial<ArenaConnection> = {}
): ArenaConnection {
    const arenaRoomSnapshot = createArenaRoomSnapshot();
    return {
        session: {
            clientId: 'hunter-1',
            accessToken: 'token-1',
            username: 'hunter',
            sessionId: 'session-1',
            expiresAtEpochMs: 61_000
        },
        connectionState: 'connected',
        error: undefined,
        roomId: 'arena-1',
        rooms: [
            toRallarRoomSummary({
                snapshot: arenaRoomSnapshot,
                sessionId: 'session-1',
                currentRoomRef: arenaRoomSnapshot.group
            })
        ],
        ...arenaConnectionDefaults,
        ...overrides
    };
}
