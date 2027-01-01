/// <reference types="vite/types/importMeta.d.ts" />

import { useEffect } from 'react';

import { GuestSeatEndedNotice } from '@shared-react/disconnection/guest-seat-ended-notice.tsx';
import { TabDisconnectionNotice } from '@shared-react/disconnection/tab-disconnection-notice.tsx';
import { useLongReconnect } from '@shared-react/disconnection/use-long-reconnect.ts';
import { usePageReloadAtSafePoint } from '@shared-react/page-reload/use-page-reload-at-safe-point.ts';
import type { PageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

import { GameHudLayout } from './game/hud/GameHudLayout.tsx';
import { RelicFloatingHud, RelicOverlays } from './game/hud/relic-overlays.tsx';
import { summarizeRelicHuntersRuntime } from './game/hud/relic-runtime-diagnostics.tsx';
import { RelicSidePanel } from './game/hud/relic-side-panel.tsx';
import { RelicStatus } from './game/hud/relic-status.tsx';
import { RelicTimeline } from './game/hud/relic-timeline.tsx';
import { phaseLabel } from './game/lang.ts';
import type { RelicHuntersRuntime } from './game/relic-hunters-runtime.ts';
import { RelicScene } from './game/relic-scene.tsx';
import { isRelicDisconnected } from './game/runtime/is-relic-disconnected.ts';
import { playUiSound } from './game/sound.ts';
import { useRelicHunters } from './game/use-relic-hunters.ts';
import { useRelicPlayback, type RelicPlayback } from './game/use-relic-playback.ts';
import { useRelicPreferences } from './game/use-relic-preferences.ts';
import { useRelicTurn, type RelicTurn } from './game/use-relic-turn.ts';
import { isRelicReloadSafePoint } from './is-relic-reload-safe-point.ts';

interface AppProps {
    readonly pageReload: PageReloadAtSafePoint;
}

export default function App({ pageReload }: AppProps) {
    const game = useRelicHunters();
    const longReconnect = useLongReconnect(rallar.ws);
    usePageReloadAtSafePoint(pageReload, isRelicReloadSafePoint(game));
    const preferences = useRelicPreferences(!!game.session);
    const playback = useRelicPlayback(game, preferences.lang);
    const turn = useRelicTurn(game, preferences, playback.events);
    useRelicRuntimeDiagnostics(game);
    return (
        <GameHudLayout
            scene={<RelicGameScene game={game} turn={turn} playback={playback} />}
            top={
                <RelicStatus
                    phaseText={phaseLabel(toRelicStatusPhase(game, longReconnect), preferences.lang)}
                    snapshot={game.snapshot}
                    onToggleHelp={() => preferences.setHelpVisible(!preferences.helpVisible)}
                />
            }
            side={
                // The panels' own reads can connect the page again, so a disconnection closes them.
                showsDisconnectionNotice(game)
                    ? null
                    : (
                        <RelicSidePanel
                            game={game}
                            longReconnect={longReconnect}
                            turn={turn}
                            preferences={preferences}
                            playback={playback}
                        />
                    )
            }
            bottom={
                <RelicTimeline
                    snapshot={game.snapshot}
                    localPlayerId={game.participation === 'player' ? game.playerId : undefined}
                    revealedEvents={playback.events}
                    lastEvent={playback.lastEvent}
                    lang={preferences.lang}
                />
            }
            floating={<RelicFloatingHud game={game} turn={turn} preferences={preferences} playback={playback} />}
            overlays={
                <>
                    <RelicOverlays game={game} turn={turn} preferences={preferences} playback={playback} />
                    <RelicDisconnectionNotice game={game} />
                    <GuestSeatEndedNotice auth={rallar.auth} roomNoun="expedition" />
                </>
            }
        />
    );
}

/** A hunter whose socket reconnects for long plays on, and reads what a returning one does; without a room none returns. */
function toRelicStatusPhase(
    { connectionState, roomId, snapshot }: RelicHuntersRuntime.Connection,
    longReconnect: boolean
): string {
    if (connectionState === 'rejoining' && roomId === undefined) {
        return 'reconnecting';
    }
    const returning = connectionState === 'rejoining' || longReconnect && snapshot !== undefined;
    return returning ? 'rejoining' : snapshot?.phase ?? connectionState;
}

/** A page that returns by itself shows none. */
function showsDisconnectionNotice({ connectionState }: RelicHuntersRuntime.Connection): boolean {
    return connectionState === 'replaced' || connectionState === 'rejoin-failed';
}

function RelicDisconnectionNotice({ game }: { readonly game: RelicHuntersRuntime.Connection; }) {
    if (!showsDisconnectionNotice(game)) {
        return null;
    }
    return (
        <TabDisconnectionNotice
            takenOver={game.connectionState === 'replaced'}
            gameName="Relic Hunters"
            roomNoun="expedition"
            error={game.error}
            onReconnect={game.reconnect}
        />
    );
}

interface RelicGameSceneProps {
    readonly game: RelicHuntersRuntime.Connection;
    readonly turn: RelicTurn;
    readonly playback: RelicPlayback;
}

function RelicGameScene({ game, turn, playback }: RelicGameSceneProps) {
    if (!game.snapshot) {
        return (
            <img
                className="relic-opening"
                src="/relic-opening.webp"
                alt="Relic Hunters opening scene"
                draggable={false}
            />
        );
    }
    const connected = !isRelicDisconnected(game.connectionState);
    const pickup = async (relicId: string) => {
        if (game.canCommand) {
            playUiSound('select');
            await game.pickupRelic(relicId);
        }
    };
    return (
        <RelicScene
            snapshot={game.snapshot}
            localPlayerId={game.participation === 'player' ? game.playerId : undefined}
            selectedRoomId={turn.selection.roomId}
            primedAction={turn.primedAction}
            focusRoomId={playback.focusRoomId}
            rtcReady={game.diagnostics.rtcReady}
            connected={connected}
            inputEnabled={connected && game.participation === 'player' &&
                (game.snapshot.phase === 'planning' || game.snapshot.phase === 'finished')}
            reviewDirector={turn.viewModel.isAdmin}
            onSelectRoom={turn.selection.setRoomId}
            onPrimeAction={turn.selection.prime}
            pickupEnabled={game.canCommand}
            onPickupRelic={pickup}
            onReviewPlaybackComplete={turn.actions.continueReview}
        />
    );
}

function useRelicRuntimeDiagnostics(game: RelicHuntersRuntime.Connection): void {
    useEffect(() => {
        if (import.meta.env.DEV) {
            Object.defineProperty(window, '__relicHuntersRuntime', {
                configurable: true,
                value: summarizeRelicHuntersRuntime(game.roomId, game.diagnostics, game.snapshot)
            });
        }
    }, [game.diagnostics, game.roomId, game.snapshot]);
}
