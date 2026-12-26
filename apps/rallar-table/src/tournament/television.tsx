import { RoundBoard } from '../game-night/round-table.tsx';
import { nightGames } from '../game-night/round.ts';
import { InvitationQr } from '../table-invitation.tsx';
import type { AssignmentView, CupView } from './cup.ts';
import type { DrawMatch } from './draw.ts';
import { entrantLabel } from './entrant-label.ts';
import type { TournamentView } from './roster.ts';
import type { TournamentScreen } from './screen.ts';
import './television.css';

interface DrawProps {
    readonly view: TournamentView;
    readonly cup: CupView;
}

export function Television({ screen }: { readonly screen: TournamentScreen; }) {
    const { view, mode, invitation } = screen;
    const { cup } = view;
    const assignments = cup?.assignments ?? [];
    const final = assignments.find((entry) =>
        cup?.draw.matches.find((match) => match.slot === entry.slot)?.round === 'Final'
    );
    const featured = assignments.find((entry) => entry.table === mode);
    const games = final ? [final] : mode === 'bracket' ? [] : featured ? [featured] : assignments;
    return (
        <section className="cup-tv" aria-label="TV view">
            <div className="cup-banner">
                <h1>{view.title}</h1>
                <b>{cup ? nightGames[cup.game] : 'Registration open'}</b>
            </div>
            {!cup ? <CheckIn view={view} invitation={invitation} /> : games.length === 0
                ? <TournamentDraw view={view} cup={cup} />
                : (
                    <>
                        <div className="cup-broadcast" data-single={games.length === 1}>
                            {games.map((game) => <Broadcast key={game.slot} view={view} game={game} final={!!final} />)}
                        </div>
                        <CallStrip view={view} cup={cup} />
                    </>
                )}
        </section>
    );
}

function CheckIn({ view, invitation }: Pick<TournamentScreen, 'view' | 'invitation'>) {
    return (
        <div className="cup-check-in">
            <section>
                <h2>Checked in · {view.entrants.filter((entry) => entry.present).length}</h2>
                <ul>
                    {view.entrants.map((entry) => (
                        <li key={entry.id}>
                            <bdi>{screenLabel(view, entry.id)}</bdi>
                            {!entry.present && <small>Away</small>}
                        </li>
                    ))}
                </ul>
                <p>No phone? Ask the host to add you.</p>
            </section>
            {invitation && (
                <div>
                    <h2>Scan to join</h2>
                    <InvitationQr link={invitation} />
                </div>
            )}
        </div>
    );
}

function TournamentDraw({ view, cup }: DrawProps) {
    const { matches, champion } = cup.draw;
    const rounds = [...new Set(matches.map((match) => match.round))];
    return (
        <section aria-label="Tournament bracket">
            {champion !== null && <strong className="cup-champion">Champion · {screenLabel(view, champion)}</strong>}
            <div className="cup-tree">
                {rounds.map((round) => (
                    <div key={round} className="cup-column">
                        <h2>{round}</h2>
                        {matches.filter((match) => match.round === round).map((match) => (
                            <MatchCard key={match.slot} view={view} cup={cup} match={match} />
                        ))}
                    </div>
                ))}
            </div>
        </section>
    );
}

function MatchCard({ view, cup, match }: DrawProps & { readonly match: DrawMatch; }) {
    const { winner, slot, players, sources } = match;
    const active = cup.assignments.find((game) => game.slot === slot);
    const status = winner !== null
        ? 'Complete'
        : !active
        ? 'Waiting'
        : active.view.paused
        ? 'Paused'
        : active.view.match
        ? 'Live'
        : 'Called';
    return (
        <div className="cup-slot">
            <article aria-label={'Match ' + slot}>
                <small>
                    #{slot} · {status}
                    {active && ' · Table ' + active.table}
                    {active?.station && ' · Station ' + active.station}
                </small>
                {players.map((id, index) => (
                    <bdi key={index} data-winner={winner !== null && winner === id}>
                        {id === null ? 'Winner of #' + sources?.[index] : screenLabel(view, id)}
                    </bdi>
                ))}
            </article>
        </div>
    );
}

interface BroadcastProps {
    readonly view: TournamentView;
    readonly game: AssignmentView;
    readonly final: boolean;
}

function Broadcast({ view, game, final }: BroadcastProps) {
    const { players, table, station, ready } = game;
    const { match, paused } = game.view;
    const names = players.map((id) => screenLabel(view, id));
    const side = match?.position.side;
    const status = paused ? 'Paused · reconnecting' : side === undefined
        ? 'Called · ' + ready.length + ' of 2 ready'
        : names[side] + ' to move';
    return (
        <section className="night-round" data-game={game.view.game} aria-label={'Table ' + table}>
            <h2>{final && 'Final · '}Table {table} · {station ? 'Station ' + station : 'Phones'}</h2>
            <p>{names.join(' vs ')}</p>
            <strong data-turn={paused ? undefined : side}>{status}</strong>
            {match && (
                <div className="play">
                    <RoundBoard key={match.id} view={game.view} ended={false} />
                </div>
            )}
        </section>
    );
}

function CallStrip({ view, cup }: DrawProps) {
    const { matches } = cup.draw;
    const waiting = matches.filter((match) =>
        match.winner === null && !cup.assignments.some((game) => game.slot === match.slot)
    );
    const next = waiting.find((match) => !match.players.includes(null)) ?? waiting[0];
    const results = matches.flatMap((match) =>
        match.winner === null ? [] : [screenLabel(view, match.winner) + ' won #' + match.slot]
    );
    return (
        <div className="cup-strip">
            {next && (
                <p>
                    Next ·{' '}
                    {next.players.map((id, i) =>
                        id === null ? 'Winner of #' + next.sources?.[i] : screenLabel(view, id)
                    ).join(' vs ')}
                </p>
            )}
            {results.length > 0 && <p>{results.join(' · ')}</p>}
        </div>
    );
}

function screenLabel(view: TournamentView, id: number) {
    const label = entrantLabel(view, id);
    const characters = Array.from(label);
    if (characters.length <= 13) {
        return label;
    }
    const shortened = characters.slice(0, 9).join('').trimEnd() + '…';
    return label.startsWith('#' + id + ' · ') ? shortened : '#' + id + ' · ' + shortened;
}
