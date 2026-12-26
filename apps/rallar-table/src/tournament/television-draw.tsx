import { nightGames } from '../game-night/round.ts';
import { League } from './competition.tsx';
import { gameFor, reportLabel, type CupView } from './cup.ts';
import { isComplete, type DrawMatch } from './draw.ts';
import { entrantLabel } from './entrant-label.ts';
import type { TournamentView } from './roster.ts';

interface DrawProps {
    readonly view: TournamentView;
    readonly cup: CupView;
}

export function TournamentDraw({ view, cup }: DrawProps) {
    const { matches, champion } = cup.draw;
    const title = champion !== null && (
        <strong className="cup-champion">Champion · {screenLabel(view, champion)}</strong>
    );
    function card(match: DrawMatch) {
        return <MatchCard key={match.slot} view={view} cup={cup} match={match} />;
    }
    if (cup.draw.format !== 'knockout') {
        const league = cup.draw.format === 'round-robin';
        return (
            <section className="cup-schedule">
                <h2>
                    {league ? 'Round robin' : 'Winner stays'} · {matches.filter(isComplete).length} of {matches.length}
                    {' '}
                    matches
                </h2>
                {title}
                {league
                    ? (
                        <div className="cup-league">
                            <League view={view} cup={cup} label={screenLabel} details={false} />
                            {cup.assignments.length > 0 && (
                                <div className="cup-column">
                                    {cup.assignments.map(({ slot }) => card(matches[slot - 1]))}
                                </div>
                            )}
                        </div>
                    )
                    : <div className="cup-column">{matches.map(card)}</div>}
                {(league || !matches.every(isComplete)) && <CallStrip view={view} cup={cup} />}
            </section>
        );
    }
    const rounds = [...new Set(matches.map((match) => match.round))];
    return (
        <section aria-label="Tournament bracket">
            {title}
            <div className="cup-tree">
                {rounds.map((round) => (
                    <div key={round} className="cup-column">
                        <h2>{round}</h2>
                        {matches.filter((match) => match.round === round).map(card)}
                    </div>
                ))}
            </div>
        </section>
    );
}

function MatchCard({ view, cup, match }: DrawProps & { readonly match: DrawMatch; }) {
    const { winner, slot, players } = match;
    const active = cup.assignments.find((game) => game.slot === slot);
    const status = isComplete(match)
        ? 'Complete' + resultSource(match)
        : !active
        ? 'Waiting'
        : active.physical
        ? reportLabel(active.physical)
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
                    {active?.physical && ' · Physical board'}
                    {active?.station && ' · Station ' + active.station}
                </small>
                {players.map((id, index) => (
                    <bdi key={index} data-winner={winner !== null && winner === id}>
                        {id === null ? placeholder(match, index) : screenLabel(view, id)}
                    </bdi>
                ))}
            </article>
        </div>
    );
}

function resultSource(match: DrawMatch) {
    return match.evidence === 'physical' ? ' · Physical board' : '';
}

function placeholder(match: DrawMatch, index: number) {
    return 'Winner of #' + (match.sources?.[index] ?? match.slot - 1);
}

export function CallStrip({ view, cup }: DrawProps) {
    const { matches } = cup.draw;
    const waiting = matches.filter((match) =>
        !isComplete(match) && !cup.assignments.some((game) => game.slot === match.slot)
    );
    const busy = new Set(cup.assignments.flatMap((game) => game.players));
    const next = waiting.find((match) => match.players.every((id) => id !== null && !busy.has(id))) ?? waiting[0];
    const recent = cup.draw.format === 'round-robin'
        ? cup.draw.recentResults.map((slot) => matches[slot - 1])
        : matches;
    const results = recent.flatMap((match) => {
        if (match.winner !== null) {
            return [screenLabel(view, match.winner) + ' won #' + match.slot + resultSource(match)];
        }
        return match.drawn ? ['Draw #' + match.slot + resultSource(match)] : [];
    });
    return (
        <div className="cup-strip">
            {next && (
                <p>
                    Next ·{' '}
                    {next.players.map((id, i) => id === null ? placeholder(next, i) : screenLabel(view, id)).join(
                        ' vs '
                    )}
                    {cup.mixedGames && ' · ' + nightGames[gameFor(cup, next)]}
                </p>
            )}
            {results.length > 0 && <p>{(cup.draw.format === 'knockout' ? results : results.slice(-2)).join(' · ')}</p>}
        </div>
    );
}

export function screenLabel(view: TournamentView, id: number) {
    const label = entrantLabel(view, id);
    const characters = Array.from(label);
    if (characters.length <= 13) {
        return label;
    }
    const shortened = characters.slice(0, 9).join('').trimEnd() + '…';
    return label.startsWith('#' + id + ' · ') ? shortened : '#' + id + ' · ' + shortened;
}
