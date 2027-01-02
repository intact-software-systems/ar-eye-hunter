import { nightGames } from '../../public-description.ts';
import {
    alternateGame,
    gameFor,
    type CupState,
    type CupView
} from './cup.ts';
import { isComplete, standings } from './draw.ts';
import { entrantLabel } from './entrant-label.ts';
import type { TournamentView } from './roster.ts';
import type { TournamentActions } from './use-tournament.ts';

interface CompetitionProps extends TournamentActions {
    readonly game: CupState['game'];
    readonly view: TournamentView;
}

export function Competition({ game, view, organizer, submit }: CompetitionProps) {
    const { format, mixedGames, cup } = view;
    return (
        <>
            {!cup && organizer && (
                <label>
                    Tournament format
                    <select
                        value={format}
                        onChange={(event) => {
                            const next = event.target.value;
                            if (next === 'round-robin' || next === 'knockout' || next === 'winner-stays') {
                                void submit({ type: 'format', format: next, mixedGames: false });
                            }
                        }}
                    >
                        <option value="knockout">Knockout</option>
                        <option value="round-robin">Round robin</option>
                        <option value="winner-stays">Winner stays</option>
                    </select>
                </label>
            )}
            {format === 'round-robin' && (
                <>
                    <p>
                        Round robin · 3 points for a win, 1 for a draw and 0 for a loss. Tied players share the same
                        rank.
                    </p>
                    {!cup && organizer && (
                        <button
                            role="checkbox"
                            aria-label="Alternate games"
                            aria-checked={mixedGames}
                            onClick={() => submit({ type: 'format', format, mixedGames: !mixedGames })}
                        >
                            {mixedGames ? '✓ ' : ''}Alternate games · {nightGames[game]} and{' '}
                            {nightGames[alternateGame(game)]}
                        </button>
                    )}
                    {cup && <League view={view} cup={cup} />}
                </>
            )}
            {format === 'winner-stays' && (
                <p>
                    Winner stays · The winner faces the next challenger until everyone has played. Replay a draw with
                    swapped seats.
                </p>
            )}
            {format === 'knockout' && <p>Knockout · Winners advance. Replay a draw with swapped seats.</p>}
        </>
    );
}

interface LeagueProps {
    readonly view: TournamentView;
    readonly cup: CupView;
    readonly label?: typeof entrantLabel;
    readonly details?: boolean;
}
export function League({ view, cup, label = entrantLabel, details = true }: LeagueProps) {
    const { draw } = cup;
    const scores = standings(draw);
    const tied = draw.matches.every(isComplete) && draw.champion === null;
    const games = [...new Set(draw.matches.map((match) => gameFor(cup, match)))];
    return (
        <>
            {tied && (
                <h2>
                    Joint champions ·{' '}
                    {scores.filter((row) => row.rank === 1).map((row) => label(view, row.id)).join(', ')}
                </h2>
            )}
            <table aria-label="Championship points">
                <caption>Championship points</caption>
                <thead>
                    <tr>
                        <th>Rank</th>
                        <th>Player</th>
                        <th>Played</th>
                        <th>Points</th>
                    </tr>
                </thead>
                <tbody>
                    {scores.map((row) => (
                        <tr key={row.id}>
                            <td>{row.rank}</td>
                            <th scope="row">{label(view, row.id)}</th>
                            <td>{row.played}</td>
                            <td>{row.points}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {details && cup.mixedGames && games.map((game) => {
                const matches = draw.matches.filter((match) => gameFor(cup, match) === game);
                return (
                    <details key={game}>
                        <summary>{nightGames[game]} results</summary>
                        {standings({ ...draw, matches }).map((row) => (
                            <p key={row.id}>{label(view, row.id)} · {row.wins} wins · {row.draws} draws</p>
                        ))}
                    </details>
                );
            })}
        </>
    );
}
