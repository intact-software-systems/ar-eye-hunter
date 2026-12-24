// @vitest-environment happy-dom
import {
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    arenaSnapshot,
    emitAuthState,
    mockRallar,
    requireButton,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ArenaMatchState } from '@ar-eye-hunter/arena-contracts.ts';
import type { RallarAuthChangeReason } from '@shared-web/browser/session/rallar-auth-facade.ts';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import App from '../../../apps/ar-eye-hunter-v1/src/app.tsx';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { startQuietPageReloadAtSafePoint } from '../shared-web/page-reload/page-reload-fixtures.ts';
import { TRUE_DEVICE_CLOCK } from './page-clock-fixture.ts';

vi.mock('../../../apps/ar-eye-hunter-v1/src/game/babylon-arena.tsx', () => ({ BabylonArena: () => null }));

const GUEST: AuthSession = { ...session, guestRoom: arenaRoomRef };

async function seatPlayer(player: AuthSession): Promise<void> {
    mockRallar.session.mockReturnValue(player);
    mockRallar.auth.restore.mockReturnValue(player);
    mockRallar.start.mockResolvedValue({ ...await mockRallar.start(), session: player });
}

/** The page of a player whose arena shows the match, which its director sent it. */
async function openArena(arena: ArenaRuntimeTestHarness, player: AuthSession, status: ArenaMatchState['status']): Promise<void> {
    await seatPlayer(player);
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
    await deliverMatch(player, status);
    expect(arena.current?.arenaSnapshot?.match?.status).toBe(status);
}

async function deliverMatch(player: AuthSession, status: ArenaMatchState['status']): Promise<void> {
    const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
    const now = Date.now();
    const match: ArenaMatchState = {
        matchId: 'match-1',
        status,
        enrollment: 'open',
        durationMs: 60_000,
        directorSessionId: 'director-session',
        startedAtEpochMs: now - 60_000,
        endsAtEpochMs: status === 'complete' ? now : now + 60_000,
        baseline: {},
        ...(status === 'complete' && {
            endedAtEpochMs: now,
            results: [{ rank: 1, sessionId: player.sessionId, username: player.username, scoreDelta: 7, killsDelta: 2, deathsDelta: 1 }]
        })
    };
    await act(async () =>
        config?.onSnapshot?.(createRallarGameEnvelope({
            protocol: 'ar-eye-hunter.v1',
            kind: 'snapshot',
            roomRef: arenaRoomRef,
            senderId: 'director-session',
            senderGenerationId: 'generation-director-session',
            seq: 1,
            directorEpoch: 1,
            sentAtEpochMs: now,
            payload: { ...arenaSnapshot(5), match }
        }))
    );
}

/** As the platform does it: the session is gone first, then the page's rooms, and then the app is told why. */
async function endSession(reason: RallarAuthChangeReason): Promise<void> {
    mockRallar.session.mockReturnValue(undefined);
    await act(async () => {
        for (const [listener] of mockRallar.rooms.onChange.mock.calls) {
            listener({ rooms: [], members: [], currentRoomId: undefined });
        }
    });
    await emitAuthState({ authenticated: false, reason });
}

describe('the results of a finished match, when a guest is told that the seat has ended', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => arena.reset());
    afterEach(() => arena.dispose());

    it('stay on the screen, and go when another player signs in', async () => {
        await openArena(arena, GUEST, 'complete');
        await endSession('expired');

        expect(arena.current?.connectionState).toBe('signed-out');
        expect(arena.current?.roomId).toBeUndefined();
        expect(arena.current?.arenaSnapshot?.match?.results?.[0].scoreDelta).toBe(7);

        await emitAuthState({ authenticated: true, reason: 'login', session: { ...session, sessionId: 'next-session' } });
        expect(arena.current?.arenaSnapshot).toBeUndefined();
    });

    it('close, and show again with the next match on offer when the guest returns to the same arena', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        const container = document.body.appendChild(document.createElement('div'));
        const root = createRoot(container);
        onTestFinished(async () => {
            await act(async () => root.unmount());
            container.remove();
            vi.unstubAllGlobals();
        });
        const readButtons = () => [...container.querySelectorAll('[aria-label="Match results"] button')].map((button) => button.textContent);
        await seatPlayer(GUEST);
        await act(async () => root.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint(), clock: TRUE_DEVICE_CLOCK })));
        await waitForState(() => vi.mocked(createArenaRallarGameMatch).mock.calls.length > 0);
        await deliverMatch(GUEST, 'complete');
        expect(readButtons()).toContain('Play again');
        await endSession('expired');
        expect(readButtons()).toEqual(['Close results']);

        await act(async () => requireButton(container, 'Close results').click());
        expect(readButtons()).toEqual([]);

        const returned = { ...GUEST, sessionId: 'returned-session' };
        await seatPlayer(returned);
        vi.mocked(createArenaRallarGameMatch).mockClear();
        await emitAuthState({ authenticated: true, reason: 'login', session: returned });
        await waitForState(() => vi.mocked(createArenaRallarGameMatch).mock.calls.length > 0);
        await deliverMatch(returned, 'complete');
        expect(readButtons()).toContain('Play again');
    });
});

describe('the arena goes from the screen', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => arena.reset());
    afterEach(() => arena.dispose());

    it.each(
        [
            ['a guest whose match had not finished', GUEST, 'active', 'expired'],
            ['a guest who left it', GUEST, 'complete', 'logout'],
            ['a registered player who signed out', session, 'complete', 'logout'],
            ['a registered player whose session expired', session, 'complete', 'expired']
        ] as const
    )('of %s', async (_player, player, status, reason) => {
        await openArena(arena, player, status);
        await endSession(reason);
        expect(arena.current?.arenaSnapshot).toBeUndefined();
    });
});

describe('the end of a session, told beside the sign-in form', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => arena.reset());
    afterEach(() => arena.dispose());

    it.each(
        [
            ['a registered player whose session expired', session, 'expired', 'Your session has ended. Sign in to continue.'],
            ['a registered player whose session was refused', session, 'unauthorized', 'Your session has ended. Sign in to continue.'],
            ['a registered player who signed out', session, 'logout', undefined],
            ['a guest, who has a notice for it', GUEST, 'expired', undefined]
        ] as const
    )('to %s', async (_player, player, reason, error) => {
        await openArena(arena, player, 'active');
        await endSession(reason);
        expect(arena.current?.connectionState).toBe('signed-out');
        expect(arena.current?.error).toBe(error);
        await emitAuthState({ authenticated: true, reason: 'login', session: { ...session, sessionId: 'next-session' } });
        expect(arena.current?.error).toBeUndefined();
    });
});
