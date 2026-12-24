import type { ArenaMatchState } from '@ar-eye-hunter/arena-contracts.ts';
import type { PageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import type { ArenaConnection } from '../game/arena-runtime/arena-connection-contracts.ts';
import { ArenaRematchControls } from './arena-rematch-controls.tsx';

/** The last match's result, or its cancellation, that the page shows. */
export type ArenaShownOutcome = ArenaCancelledOutcome | ArenaCompletedOutcome;
interface ArenaCancelledOutcome {
    readonly id: string;
    readonly cancelled: true;
}
interface ArenaCompletedOutcome {
    readonly id: string;
    readonly cancelled: false;
    readonly match: ArenaMatchState;
}

interface MatchWinnerOverlayProps {
    readonly match: ArenaMatchState;
    readonly arena: ArenaConnection;
    /** The page's reload, which a player's step into the next match may take first (D1116 Q8). */
    readonly pageReload: PageReloadAtSafePoint;
    readonly onReturn: () => void;
}
interface ArenaMatchOutcomeProps extends Omit<MatchWinnerOverlayProps, 'match'> {
    readonly outcome: ArenaShownOutcome | undefined;
}

/** The outcome the page shows: a completed match or a cancelled tournament one, until its player returns from it. */
export function resolveShownArenaOutcome(
    match: ArenaMatchState | undefined,
    arena: Pick<ArenaConnection, 'tournament'>,
    returnedFrom: string | undefined
): ArenaShownOutcome | undefined {
    const native = arena.tournament.snapshot;
    const outcome: ArenaShownOutcome | undefined = native?.status === 'cancelled'
        ? { id: native.binding.gameId, cancelled: true }
        : match && { id: match.matchId, cancelled: false, match };
    return outcome?.id === returnedFrom ? undefined : outcome;
}

export function ArenaMatchOutcome({ outcome, arena, pageReload, onReturn }: ArenaMatchOutcomeProps) {
    if (outcome?.cancelled) {
        return (
            <section className="match-winner" role="dialog" aria-modal="false" aria-label="Tournament match cancelled">
                <div className="match-winner__panel">
                    <h2>Tournament match cancelled</h2>
                    <p>This attempt has stopped. No further score or result will be accepted.</p>
                    <button type="button" onClick={onReturn}>Return to tournament bracket</button>
                </div>
            </section>
        );
    }
    return outcome
        ? (
            <MatchWinnerOverlay
                match={outcome.match}
                arena={arena}
                pageReload={pageReload}
                onReturn={onReturn}
            />
        )
        : null;
}

export function MatchWinnerOverlay({
    match,
    arena,
    pageReload,
    onReturn
}: MatchWinnerOverlayProps) {
    const winner = match.results?.[0];
    const tied = arena.tournament.mode === 'tournament' && winner !== undefined &&
        match.results?.[1]?.scoreDelta === winner.scoreDelta;
    return (
        <section className="match-winner" role="dialog" aria-modal="false" aria-label="Match results">
            <div className="match-winner__panel">
                <span className="match-winner__eyebrow">Arena Match Complete</span>
                <h2>
                    {tied
                        ? 'Tied score — replay required'
                        : winner
                        ? `${winner.username} survives the metrics`
                        : 'The metrics are inconclusive'}
                </h2>
                <p>
                    {tied
                        ? 'Equal native scores do not advance either player. Return to the bracket for a fresh match.'
                        : winner
                        ? `${winner.scoreDelta} score, ${winner.killsDelta} eliminations, ${winner.deathsDelta} deaths. HR calls this character building.`
                        : 'Nobody won, which is legally cheaper.'}
                </p>
                <div className="match-results">
                    {(match.results ?? []).slice(0, 5).map((standing) => (
                        <div className="match-result-row" key={standing.sessionId}>
                            <strong>#{standing.rank} {standing.username}</strong>
                            <span>{standing.scoreDelta} pts</span>
                            <span>{standing.killsDelta} K</span>
                            <span>{standing.deathsDelta} D</span>
                        </div>
                    ))}
                </div>
                <ArenaRematchControls
                    key={`${arena.session?.sessionId}:${match.matchId}`}
                    match={match}
                    arena={arena}
                    pageReload={pageReload}
                />
                {!arena.session
                    ? <button type="button" onClick={arena.closeResults}>Close results</button>
                    : arena.tournament.mode === 'tournament'
                    ? <button type="button" onClick={onReturn}>Return to tournament bracket</button>
                    : <CasualArenaActions arena={arena} />}
            </div>
        </section>
    );
}

function CasualArenaActions({ arena }: Pick<MatchWinnerOverlayProps, 'arena'>) {
    return (
        <div className="button-grid" aria-label="Arena actions">
            <button type="button" disabled={arena.leaving} onClick={() => void arena.leaveRoom()}>
                {arena.leaving ? 'Leaving…' : 'Leave arena'}
            </button>
            {arena.spectating
                ? (
                    <button type="button" disabled={arena.leaving} onClick={() => void arena.joinAsPlayer()}>
                        Join as player
                    </button>
                )
                : (
                    <button
                        type="button"
                        disabled={arena.leaving}
                        onClick={() => arena.roomId && void arena.watchRoom(arena.roomId)}
                    >
                        Watch next match
                    </button>
                )}
            {!arena.spectating && !arena.directorStatus.isDirector && (
                <button
                    type="button"
                    onClick={() => void arena.appointSelfAsDirector()}
                >
                    Appoint this SPA
                </button>
            )}
        </div>
    );
}
