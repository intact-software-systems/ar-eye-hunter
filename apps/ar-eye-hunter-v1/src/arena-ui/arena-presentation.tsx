import {
    useEffect,
    useState,
    type Dispatch,
    type SetStateAction
} from 'react';

import type {
    ArenaMatchState,
    PlayerCombatState,
    PlayerLoadoutState,
    PlayerVitalsState
} from '@ar-eye-hunter/arena-contracts.ts';
import { createInitialCombatState, createInitialVitalsState } from '@ar-eye-hunter/arena-player-state.ts';
import { createInitialLoadoutState, getWeaponStats } from '@ar-eye-hunter/arena-weapons.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { ModelQualitySelect } from '../../../../packages/game-assets/model-quality-select.tsx';
import type { ModelQuality } from '../../../../packages/game-assets/model-quality.ts';

import type { ArenaPageClock } from '../game/arena-page-clock.ts';
import type { ArenaConnection } from '../game/arena-runtime/arena-connection-contracts.ts';
import { BabylonArena } from '../game/babylon-arena.tsx';
import { colorForId } from '../game/color.ts';
import { toRejoiningArenaLink } from '../game/squad-link.ts';
import { toArenaMatchLabel } from './arena-match-start.ts';
import { SquadLinkChip } from './squad-link-chip.tsx';
import { toDirectorLabel } from './to-arena-labels.ts';

interface ArenaPresentationClock {
    readonly matchId: string | undefined;
    readonly nowEpochMs: number;
}

interface ArenaPresentation {
    readonly quality: ModelQuality;
    readonly chooseQuality: (quality: ModelQuality) => void;
    readonly localCombat: PlayerCombatState;
    readonly localVitals: PlayerVitalsState;
    readonly localLoadout: PlayerLoadoutState;
    readonly setLocalCombat: Dispatch<SetStateAction<PlayerCombatState>>;
    readonly setLocalVitals: Dispatch<SetStateAction<PlayerVitalsState>>;
    readonly setLocalLoadout: Dispatch<SetStateAction<PlayerLoadoutState>>;
    readonly localColor: string;
    readonly matchRemainingMs: number;
    readonly winnerMatch: ArenaMatchState | undefined;
}

export interface ArenaPresentationProps {
    readonly arena: ArenaConnection;
    readonly presentation: ArenaPresentation;
    /** The arena runs on while its socket reconnects for long; the page only says so. */
    readonly reconnecting: boolean;
}
interface ArenaSceneProps extends ArenaPresentationProps {
    readonly clock: ArenaPageClock;
    readonly diagnosticsAttributes: Readonly<Record<string, string>>;
}
interface ArenaHudProps extends ArenaPresentationProps {
    readonly diagnosticsOpen: boolean;
    readonly onToggleDiagnostics: () => void;
    readonly onOpenDiagnostics: () => void;
}

export function useArenaPresentation(arena: ArenaConnection, nowMs: () => number): ArenaPresentation {
    const [quality, chooseQuality] = useState<ModelQuality>('auto');
    const [localCombat, setLocalCombat] = useState(createInitialCombatState);
    const [localVitals, setLocalVitals] = useState(createInitialVitalsState);
    const [localLoadout, setLocalLoadout] = useState(createInitialLoadoutState);
    const [clock, setClock] = useState<ArenaPresentationClock>(() => ({ matchId: undefined, nowEpochMs: nowMs() }));
    const match = arena.arenaSnapshot?.match;
    useEffect(() => {
        if (!match) {
            return;
        }
        const interval = window.setInterval(() => setClock({ matchId: match.matchId, nowEpochMs: nowMs() }), 500);
        return () => window.clearInterval(interval);
    }, [match?.status, match?.matchId, nowMs]);
    const clockNow = clock.matchId === match?.matchId ? clock.nowEpochMs : nowMs();
    return {
        quality,
        chooseQuality,
        localCombat,
        localVitals,
        localLoadout,
        setLocalCombat,
        setLocalVitals,
        setLocalLoadout,
        localColor: colorForId(arena.session?.sessionId ?? 'local'),
        matchRemainingMs: match?.status === 'active' ? Math.max(0, match.endsAtEpochMs - clockNow) : 0,
        winnerMatch: match?.status === 'complete' ? match : undefined
    };
}

export function ArenaScene({ arena, presentation, clock, reconnecting, diagnosticsAttributes }: ArenaSceneProps) {
    const roomReady = isArenaRoomReady(arena);
    return (
        <>
            <ArenaCanvas
                arena={arena}
                presentation={presentation}
                clock={clock}
                roomReady={roomReady}
                diagnosticsAttributes={diagnosticsAttributes}
            />
            {reconnecting && roomReady && (
                <div className="arena-blocker">
                    <div className="arena-blocker__panel">Reconnecting...</div>
                </div>
            )}
        </>
    );
}

function isArenaRoomReady({ connectionState, roomId, tournament }: ArenaConnection): boolean {
    return connectionState === 'connected' && Boolean(roomId) && tournament.mode !== 'loading' &&
        (tournament.mode !== 'tournament' || tournament.snapshot?.state != null);
}

interface ArenaCanvasProps extends Omit<ArenaSceneProps, 'reconnecting'> {
    readonly roomReady: boolean;
}

function ArenaCanvas({ arena, presentation, clock, roomReady, diagnosticsAttributes }: ArenaCanvasProps) {
    return (
        <BabylonArena
            modelQuality={presentation.quality}
            localSessionId={arena.tournament.mode === 'tournament'
                ? arena.session?.clientId
                : arena.session?.sessionId}
            localUsername={arena.session?.username ?? 'hunter'}
            localColor={presentation.localColor}
            roomId={arena.roomId}
            roomReady={roomReady}
            rejoining={arena.connectionState === 'rejoining'}
            networkEnabled={arena.networkEnabled && arena.tournament.mode !== 'loading'}
            tournament={arena.tournament.snapshot
                ? {
                    snapshot: arena.tournament.snapshot,
                    sendControls: (input) => arena.tournament.owner?.sendControls(input)
                }
                : undefined}
            spectating={arena.spectating}
            authority={{
                roomId: arena.roomId,
                sessionId: arena.directorStatus.appointment?.sessionId,
                epoch: arena.directorStatus.appointment?.epoch,
                local: arena.tournament.mode === 'casual' && !arena.spectating && arena.directorStatus.isDirector,
                fresh: arena.directorStatus.isFresh && arena.networkEnabled,
                freshUntilEpochMs: arena.directorStatus.appointment
                    ? (arena.directorStatus.lastHeartbeatAtEpochMs ??
                        arena.directorStatus.appointment.appointedAtEpochMs) +
                        arena.directorStatus.appointment.heartbeatTtlMs
                    : 0
            }}
            clock={clock}
            compareDeadline={rallar.compareDeadline}
            linkState={arena.linkState}
            presenceNotices={arena.presenceNotices}
            diagnosticsAttributes={diagnosticsAttributes}
            remotePlayers={arena.remotePlayers}
            remoteShots={arena.remoteShots}
            remotePlayerHits={arena.remotePlayerHits}
            remoteEvents={arena.remoteEvents}
            getArenaSnapshot={arena.getArenaSnapshot}
            onLocalPose={arena.sendPose}
            onLocalShot={arena.sendShot}
            onPlayerHitIntent={arena.sendPlayerHit}
            onPickupIntent={arena.sendPickupIntent}
            onLocalCombatChange={presentation.setLocalCombat}
            onLocalPlayerChange={(player) => {
                presentation.setLocalVitals(player.vitals);
                presentation.setLocalLoadout(player.loadout);
            }}
            onArenaSnapshot={arena.publishArenaSnapshot}
        />
    );
}

export function ArenaHud(
    { arena, presentation, reconnecting, diagnosticsOpen, onToggleDiagnostics, onOpenDiagnostics }: ArenaHudProps
) {
    const [linkDetailsOpen, setLinkDetailsOpen] = useState(false);
    const currentRoom = arena.rooms.find((room) => room.roomId === arena.roomId);
    const rows = toHudRows(arena, presentation);
    const primary = arena.spectating ? ['Arena', 'Match', 'Threats'] : ['Score', 'Health', 'Match', 'Threats'];
    return (
        <section aria-label="Arena status" className="hud hud--top">
            <div className="brand">
                <span className="brand__mark" />
                <div>
                    <h1>AR Eye Hunter</h1>
                    <p>{currentRoom?.name ?? 'No arena room selected'}</p>
                </div>
            </div>
            <div className="status-strip" data-spectating={arena.spectating}>
                {rows.filter(([key]) => primary.includes(key)).map(([label, value]) => (
                    <div className="status-pill" key={label} data-stat={label}>
                        <span>{label}</span>
                        <strong role={label === 'Threats' && value === 'incoming' ? 'alert' : undefined}>
                            {value}
                        </strong>
                    </div>
                ))}
                <SquadLinkChip
                    linkState={reconnecting ? toRejoiningArenaLink(arena.linkState.playerCount) : arena.linkState}
                    open={linkDetailsOpen}
                    onToggle={() => setLinkDetailsOpen((open) => !open)}
                    onOpenDiagnostics={() => {
                        onOpenDiagnostics();
                        setLinkDetailsOpen(false);
                    }}
                    directorLabel={toDirectorLabel(arena.directorStatus)}
                />
                <ArenaDetails arena={arena} rows={rows} />
                <label className="arena-quality">
                    Quality<ModelQualitySelect value={presentation.quality} onChange={presentation.chooseQuality} />
                </label>
                <button
                    type="button"
                    className="diagnostics-toggle"
                    aria-expanded={diagnosticsOpen}
                    onClick={onToggleDiagnostics}
                >
                    Diag
                </button>
            </div>
        </section>
    );
}

interface ArenaDetailsProps {
    readonly arena: ArenaConnection;
    readonly rows: readonly (readonly [string, string])[];
}

function ArenaDetails({ arena, rows }: ArenaDetailsProps) {
    return (
        <details className="arena-details">
            <summary>Stats</summary>
            <dl>
                {[...rows, ['Director', toDirectorLabel(arena.directorStatus)], ['AI', arena.aiStatus]].map((
                    [label, value]
                ) => (
                    <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                    </div>
                ))}
            </dl>
        </details>
    );
}

export function ArenaPeers({ arena }: Pick<ArenaPresentationProps, 'arena'>) {
    return (
        <section className="hud hud--bottom">
            {[...arena.remotePlayers.values()].map((remote) => (
                <div className="peer-chip" key={remote.pose.sessionId}>
                    <span className="avatar-dot" style={{ background: remote.pose.color }} />
                    <strong>{remote.pose.username}</strong>
                    <span>{remote.pose.vitals ? `${Math.ceil(remote.pose.vitals.health)} hp` : remote.pose.score}</span>
                </div>
            ))}
        </section>
    );
}

function toHudRows(
    arena: ArenaConnection,
    presentation: ArenaPresentationProps['presentation']
): readonly (readonly [string, string])[] {
    const { localCombat, localVitals, localLoadout, matchRemainingMs } = presentation;
    const wave = arena.arenaSnapshot?.wave;
    const hostileEyeCount =
        arena.arenaSnapshot?.targets.filter((target) =>
            target.threat?.kind === 'beam-sentry' || target.threat?.kind === 'boss'
        ).length ?? 0;
    const incomingAttack =
        arena.arenaSnapshot?.attacks.some((attack) => attack.targetSessionId === arena.session?.sessionId) ?? false;
    if (arena.spectating) {
        return [['Arena', 'Watching'], ['Wave', wave ? `${wave.number} ${wave.phase}` : 'waiting'], [
            'Match',
            toArenaMatchLabel(arena, matchRemainingMs)
        ], ['Threats', String(hostileEyeCount)]];
    }
    return [
        ['Arena', arena.connectionState],
        ['Score', String(localCombat.score)],
        ['Health', localVitals.health <= 0 ? 'respawn' : `${Math.ceil(localVitals.health)}/${localVitals.maxHealth}`],
        ['Wave', wave ? `${wave.number} ${wave.phase}` : 'arming'],
        ['Match', toArenaMatchLabel(arena, matchRemainingMs)],
        ['Threats', incomingAttack ? 'incoming' : String(hostileEyeCount)],
        ['Weapon', getWeaponStats(localLoadout.weaponKind).label],
        ['Combo', `x${localCombat.combo}`],
        ['Overdrive', `${Math.round(localCombat.overdrive)}%`]
    ];
}
