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

import { ArenaMatchOutcome } from '../../../apps/ar-eye-hunter-v1/src/arena-ui/match-winner-overlay.tsx';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { startQuietPageReloadAtSafePoint } from '../shared-web/page-reload/page-reload-fixtures.ts';

const GUEST: AuthSession = { ...session, guestRoom: arenaRoomRef };

/** The page of a player whose arena shows the match, which its director sent it. */
async function openArena(arena: ArenaRuntimeTestHarness, player: AuthSession, status: ArenaMatchState['status']): Promise<void> {
    mockRallar.session.mockReturnValue(player);
    mockRallar.auth.restore.mockReturnValue(player);
    mockRallar.start.mockResolvedValue({ ...await mockRallar.start(), session: player });
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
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
    expect(arena.current?.arenaSnapshot?.match?.status).toBe(status);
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

    it('offer the guest a way off them, and no step into another match', async () => {
        await openArena(arena, GUEST, 'complete');
        await endSession('expired');
        const current = arena.current;
        const match = current?.arenaSnapshot?.match;
        if (!current || !match) {
            throw new Error('The arena shows no match.');
        }
        const container = document.body.appendChild(document.createElement('div'));
        const root = createRoot(container);
        onTestFinished(async () => {
            await act(async () => root.unmount());
            container.remove();
        });
        let isShown = true;
        await act(async () =>
            root.render(createElement(ArenaMatchOutcome, {
                outcome: { id: match.matchId, cancelled: false, match },
                arena: current,
                pageReload: startQuietPageReloadAtSafePoint(),
                onReturn: () => {
                    isShown = false;
                }
            }))
        );
        expect([...container.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Close results']);
        await act(async () => requireButton(container, 'Close results').click());
        expect(isShown).toBe(false);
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
