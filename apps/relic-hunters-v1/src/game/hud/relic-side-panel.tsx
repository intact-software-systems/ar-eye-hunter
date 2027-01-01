import { useEffect, useRef, useState } from 'react';

import { BrowserTournamentPanel } from '@shared-react/browser-tournament-panel.tsx';
import { FriendsPanel } from '@shared-react/friends-panel.tsx';
import { MatchmakingPanel } from '@shared-react/matchmaking-panel.tsx';
import { PartyOfferPanel } from '@shared-react/party-offers/party-offer-panel.tsx';
import { PartyPanel } from '@shared-react/party-panel.tsx';
import { ScheduledSessionsPanel } from '@shared-react/scheduled-sessions-panel.tsx';
import { RallarFriends } from '@shared-web/browser/friends/rallar-friends.ts';
import { RallarMatchmaking } from '@shared-web/browser/matchmaking/rallar-matchmaking.ts';
import { createPartyOfferSettings } from '@shared-web/browser/parties/party-offer-resource.ts';
import { RallarParty } from '@shared-web/browser/parties/rallar-party.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarScheduledSessions } from '@shared-web/browser/rooms/sessions/rallar-scheduled-sessions.ts';

import { RELIC_ROOM_SCOPE } from '../relic-hunters-browser.ts';
import { RelicRoomMove } from './relic-room-move.tsx';

import { RelicAiCompanionPanel } from '../ai/relic-ai-panel.tsx';
import { useRelicPlanningAi } from '../ai/useRelicPlanningAi.ts';
import type { RelicHuntersRuntime } from '../relic-hunters-runtime.ts';
import { playUiSound } from '../sound.ts';
import type { RelicPlayback } from '../use-relic-playback.ts';
import type { RelicPreferences } from '../use-relic-preferences.ts';
import type { RelicTurn } from '../use-relic-turn.ts';
import {
    ClueJournal,
    RoomDetailCard,
    RoomIntel
} from './relic-intel.tsx';
import {
    RelicLobby,
    RelicPreferencesControls
} from './relic-lobby.tsx';
import { CastleMap, castleMapExitDistances } from './relic-map.tsx';
import {
    computePartyCoordination,
    PartyChangePrompt,
    PartyCoordinationPanel,
    RelicPartyControls
} from './relic-party.tsx';
import { RelicReviewPanel, RelicRoundPlan } from './relic-plan.tsx';
import { RelicRoomEntry } from './relic-room-entry.tsx';
import { RallarDiagnosticsPanel } from './relic-runtime-diagnostics.tsx';
import { EscapeDecisionPanel } from './relic-score.tsx';

interface RelicSidePanelProps {
    readonly game: RelicHuntersRuntime.Connection;
    /** The page's socket has been closed for long while the platform reconnects it. */
    readonly longReconnect: boolean;
    readonly turn: RelicTurn;
    readonly preferences: RelicPreferences;
    readonly playback: RelicPlayback;
}

export function RelicSidePanel({ game, longReconnect, turn, preferences, playback }: RelicSidePanelProps) {
    const [collapsed, setCollapsed] = useState(false);
    const panel = useRef<HTMLElement>(null);
    useEffect(() => {
        const section = panel.current;
        if (section && turn.planning && section.scrollHeight > section.clientHeight) {
            section.querySelector('.action-command-panel')?.scrollIntoView({ block: 'start' });
        }
    }, [game.snapshot?.gameId, turn.planning]);
    const signedOutReason = game.session ? undefined : game.error;
    useEffect(() => {
        if (signedOutReason) {
            panel.current?.querySelector('.error-panel')?.scrollIntoView({ block: 'nearest' });
        }
    }, [signedOutReason]);
    const [dismissedPartyChange, setDismissedPartyChange] = useState<string | undefined>();
    useEffect(() => setDismissedPartyChange(undefined), [game.snapshot?.gameId]);
    const reset = async () => {
        playUiSound('reset');
        setDismissedPartyChange(undefined);
        await game.resetExpedition();
    };
    return (
        <>
            {game.session && (
                <RelicSectionMenu
                    game={game}
                    planning={turn.planning}
                    collapsed={collapsed}
                    toggle={() => setCollapsed(!collapsed)}
                />
            )}
            <section ref={panel} className="side-panel" hidden={!!game.session && collapsed} id="expedition-panels">
                <RelicRoomPanels game={game} longReconnect={longReconnect} preferences={preferences} />
                {game.session && game.roomId && (
                    <>
                        <RelicExpeditionPanel game={game} turn={turn} preferences={preferences} reset={reset} />
                        <RelicExplorationPanels game={game} turn={turn} playback={playback} />
                        <RelicPartyChange
                            game={game}
                            dismissed={dismissedPartyChange}
                            dismiss={setDismissedPartyChange}
                            reset={reset}
                        />
                    </>
                )}
                {import.meta.env.DEV && game.session && <RallarDiagnosticsPanel diagnostics={game.diagnostics} />}
                {game.error && <div className="panel error-panel" role="alert">{game.error}</div>}
            </section>
        </>
    );
}

type RelicRoomPanelsProps = Pick<RelicSidePanelProps, 'game' | 'longReconnect' | 'preferences'>;

function RelicRoomPanels({ game, longReconnect, preferences }: RelicRoomPanelsProps) {
    const [scheduledSessions] = useState(() =>
        RallarScheduledSessions.createBrowser(rallar, game.roomEntry, {
            scope: RELIC_ROOM_SCOPE
        })
    );
    const [party] = useState(() => RallarParty.createBrowser(rallar, { scope: RELIC_ROOM_SCOPE }));
    const [offers] = useState(() =>
        import.meta.env.DEV &&
            ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
            ? createPartyOfferSettings(rallar, RELIC_ROOM_SCOPE)
            : undefined
    );
    const [matchmaking] = useState(() =>
        RallarMatchmaking.createBrowser(rallar, game.roomEntry, { scope: RELIC_ROOM_SCOPE })
    );
    const [friends] = useState(() => RallarFriends.createBrowser(rallar, game.roomEntry, { scope: RELIC_ROOM_SCOPE }));
    const account = game.session && !game.session.guestRoom;
    return (
        <>
            <RelicRoomEntry game={game} longReconnect={longReconnect} />
            {account && (
                <BrowserTournamentPanel
                    browser={rallar}
                    entry={game.roomEntry}
                    catalogConfig={{ scope: RELIC_ROOM_SCOPE, limit: 20, timeoutMs: 10000 }}
                />
            )}
            {account && <PartyPanel owner={party} friends={friends} />}
            {account && offers && <PartyOfferPanel owner={offers} party={party} />}
            {account && <MatchmakingPanel party={party} owner={matchmaking} findLabel="Find an expedition" />}
            {account && (
                <ScheduledSessionsPanel
                    owner={scheduledSessions}
                    connected={game.diagnostics.middlewareConnected}
                    defaultName="Relic Hunters Expedition"
                    maxPlayers={4}
                />
            )}
            {account && (
                <FriendsPanel
                    owner={friends}
                    sessions={scheduledSessions}
                    enabled={true}
                    scope={RELIC_ROOM_SCOPE}
                    roomRef={game.roomId ? { ...RELIC_ROOM_SCOPE, groupId: game.roomId } : null}
                />
            )}
            {account && <RelicRoomMove game={game} party={party} />}
            <RelicLobby game={game} preferences={preferences} />
        </>
    );
}

interface RelicSectionMenuProps {
    readonly planning: boolean;
    readonly collapsed: boolean;
    readonly toggle: () => void;
    readonly game: RelicHuntersRuntime.Connection;
}

function RelicSectionMenu({ game, planning, collapsed, toggle }: RelicSectionMenuProps) {
    const items = [{ id: 'hud-rooms', label: 'Rooms' }];
    if (game.roomId) {
        items.push({ id: 'hud-plan', label: game.snapshot?.phase === 'planning' ? 'Plan' : 'Party' });
    }
    if (planning && !game.session?.guestRoom) {
        items.push({ id: 'hud-ai', label: 'AI' });
    }
    if (game.roomId && game.snapshot) {
        items.push({ id: 'hud-map', label: 'Map' }, { id: 'hud-intel', label: 'Intel' });
    }
    return (
        <nav className="side-panel-menu" aria-label="Side panel sections">
            {!collapsed && items.map((item) => (
                <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                        document.getElementById(item.id)?.scrollIntoView({ block: 'start', behavior: 'auto' })}
                >
                    {item.label}
                </button>
            ))}
            <button
                type="button"
                aria-expanded={!collapsed}
                aria-controls="expedition-panels"
                aria-label={collapsed ? 'Expand panel' : 'Collapse panel'}
                onClick={toggle}
            >
                {collapsed ? 'Show panel' : '−'}
            </button>
        </nav>
    );
}

interface RelicExpeditionPanelProps {
    readonly game: RelicHuntersRuntime.Connection;
    readonly turn: RelicTurn;
    readonly preferences: RelicPreferences;
    readonly reset: () => Promise<void>;
}

function RelicExpeditionPanel({ game, turn, preferences, reset }: RelicExpeditionPanelProps) {
    const account = game.session && !game.session.guestRoom ? game.session : undefined;
    const planningAi = useRelicPlanningAi({
        enabled: account !== undefined,
        snapshot: game.snapshot,
        localPlayerId: game.participation === 'player' ? game.playerId : undefined,
        localPrincipalId: game.session?.clientId,
        draft: turn.viewModel.selectedAction,
        lang: preferences.lang,
        viewModel: turn.viewModel,
        sceneObjective: turn.sceneObjective
    });
    return (
        <div id="hud-plan" className="panel stack">
            <RelicPartyControls game={game} turn={turn} preferences={preferences} />
            <div className="button-grid">
                {account && (
                    <button
                        type="button"
                        disabled={!game.canCommand || game.snapshot?.phase === 'finished' ||
                            game.snapshot?.tournament != null}
                        onClick={() => void reset()}
                    >
                        {preferences.lang === 'no' ? 'Tilbakestill' : 'Reset'}
                    </button>
                )}
                <RelicPreferencesControls preferences={preferences} />
            </div>
            <RelicRoundPlan game={game} turn={turn} lang={preferences.lang} />
            {game.snapshot && account && turn.planning && (
                <RelicAiCompanionPanel
                    state={planningAi}
                    snapshot={game.snapshot}
                    hunterName={account.username}
                    onAsk={planningAi.ask}
                    onPrime={turn.selection.prime}
                />
            )}
            <RelicReviewPanel game={game} turn={turn} lang={preferences.lang} />
        </div>
    );
}

function RelicExplorationPanels(
    { game, turn, playback }: Pick<RelicSidePanelProps, 'game' | 'turn' | 'playback'>
) {
    const snapshot = game.snapshot;
    const session = game.session;
    if (!snapshot || !session) {
        return (
            <RoomIntel
                currentRoom={turn.viewModel.currentRoom}
                moveTargets={turn.viewModel.moveTargets}
                snapshot={snapshot}
            />
        );
    }
    const coordination = computePartyCoordination(snapshot, game.playerId, turn.viewModel.selectedAction.kind);
    return (
        <>
            <EscapeDecisionPanel snapshot={snapshot} localPlayerId={game.playerId} />
            {coordination && (
                <PartyCoordinationPanel snapshot={snapshot} localPlayerId={game.playerId} summary={coordination} />
            )}
            <CastleMap
                snapshot={snapshot}
                localPlayerId={game.playerId}
                selectedRoomId={turn.selection.roomId}
                lastEvent={playback.lastEvent}
                onSelectRoom={turn.selection.setRoomId}
            />
            {turn.selection.roomId && (
                <RoomDetailCard
                    snapshot={snapshot}
                    roomId={turn.selection.roomId}
                    localPlayerId={game.playerId}
                    exitDistances={castleMapExitDistances(snapshot.map)}
                    onPrimeMove={turn.actions.selectMove}
                    onDismiss={() => turn.selection.setRoomId(undefined)}
                />
            )}
            <ClueJournal snapshot={snapshot} onSelectRoom={turn.selection.setRoomId} />
            <RoomIntel
                currentRoom={turn.viewModel.currentRoom}
                moveTargets={turn.viewModel.moveTargets}
                snapshot={snapshot}
            />
        </>
    );
}

interface RelicPartyChangeProps {
    readonly game: RelicHuntersRuntime.Connection;
    readonly dismissed: string | undefined;
    readonly dismiss: (key: string) => void;
    readonly reset: () => Promise<void>;
}

function RelicPartyChange({ game, dismissed, dismiss, reset }: RelicPartyChangeProps) {
    const snapshot = game.snapshot;
    const summary = game.rooms.find((room) => room.roomId === game.roomId);
    if (
        game.participation !== 'player' || !snapshot || !summary || snapshot.tournament !== null ||
        snapshot.phase === 'finished' ||
        snapshot.players.length === 0 ||
        snapshot.players.length === game.onlinePlayerCount
    ) {
        return null;
    }
    const key = `${game.roomId}:${snapshot.players.length}:${game.onlinePlayerCount}`;
    return key === dismissed
        ? null
        : (
            <PartyChangePrompt
                expeditionPlayers={snapshot.players.length}
                onlinePlayers={game.onlinePlayerCount}
                canReset={game.canCommand}
                onReset={game.session?.guestRoom ? null : reset}
                onContinue={() => dismiss(key)}
            />
        );
}
