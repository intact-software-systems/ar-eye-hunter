import { nightGames } from '../game-night/round.ts';
import type { DrawMatch } from './draw.ts';
import { entrantLabel } from './entrant-label.ts';
import { GameBoard } from './game-board.tsx';
import type { TournamentView } from './roster.ts';
import type { TournamentActions } from './use-tournament.ts';

interface BracketProps extends TournamentActions {
    readonly view: TournamentView;
}

export function Bracket(props: BracketProps) {
    const { view, organizer, submit } = props;
    const { cup, preview, stations } = view;
    const draw = cup ?? preview;
    if (!draw) {
        return <p>Check in four or eight players and resolve phone requests to preview the draw.</p>;
    }
    const { matches, champion } = draw.draw;
    return (
        <section aria-label="Tournament draw">
            {champion !== null && <h2>Champion · {entrantLabel(view, champion)}</h2>}
            <h2>{cup ? 'Tournament draw' : 'Draw preview'} · {nightGames[draw.game]}</h2>
            <p>
                {matches.length} matches · {draw.tableCount} {draw.tableCount === 1 ? 'table' : 'tables'} ·{' '}
                {stations.length} shared stations
            </p>
            {preview && <p>{estimateFinish(view)}</p>}
            {cup?.assignments.map((assignment) => (
                <GameBoard
                    key={assignment.slot}
                    assignment={assignment}
                    labels={assignment.players.map((id) => entrantLabel(view, id))}
                    submit={submit}
                />
            ))}
            <ol className="draw-list">
                {matches.map((match) => <Pair key={match.slot} {...props} match={match} />)}
            </ol>
            {preview && organizer && (
                <button className="primary" onClick={() => submit({ type: 'lock' })}>Lock draw</button>
            )}
        </section>
    );
}

function Pair({ view, organizer, submit, match }: BracketProps & { readonly match: DrawMatch; }) {
    const { slot, attempt, winner, round, players, sources } = match;
    const { cup, stations, entrants } = view;
    const active = cup?.assignments.find((entry) => entry.slot === slot);
    const pair = players.map((id, i) => id === null ? 'Winner of ' + sources?.[i] : entrantLabel(view, id));
    const available = stations.filter((station) => !cup?.assignments.some((entry) => entry.station === station));
    const phones = players.every((id) => entrants.some((player) => player.id === id && player.personal));
    const waiting = cup && !active && winner === null && !players.includes(null);
    return (
        <li>
            <div>
                <small>{round} · Match {slot}{attempt > 1 ? ' · Attempt ' + attempt : ''}</small>
                <p>{pair.join(' vs ')}</p>
                {winner !== null && <strong>Won · {entrantLabel(view, winner)}</strong>}
                {active && (
                    <strong>
                        Table {active.table} · {active.station ? 'Station ' + active.station : 'Phones'} ·{' '}
                        {active.view.paused ? 'Paused' : active.ready.length === 2 ? 'Live' : 'Called'}
                    </strong>
                )}
            </div>
            {active && organizer && (
                <button
                    onClick={() => {
                        if (window.confirm('Clear the board and replay this match?')) {
                            void submit({ type: 'reschedule', slot, attempt });
                        }
                    }}
                >
                    Reschedule match {slot}
                </button>
            )}
            {waiting && (cup.assignments.length >= cup.tableCount
                ? <span>Waiting for a table</span>
                : !available.length && !phones
                ? <span>Waiting for a shared station</span>
                : organizer
                ? (
                    <>
                        {phones && (
                            <button onClick={() => submit({ type: 'call', slot, attempt, station: null })}>
                                Call match {slot} · Phones
                            </button>
                        )}
                        {available.map((station) => (
                            <button
                                key={station}
                                onClick={() => submit({ type: 'call', slot, attempt, station })}
                            >
                                Call match {slot} · Station {station}
                            </button>
                        ))}
                    </>
                )
                : <span>Waiting for a call</span>)}
        </li>
    );
}

function estimateFinish({ preview, entrants, stations }: TournamentView) {
    if (!preview) {
        return '';
    }
    const shared = new Set(entrants.filter((player) => !player.personal).map((player) => player.id));
    if (shared.size && !stations.length) {
        return 'Estimated finish · pair a station for players without a phone.';
    }
    const sharedSlots = new Set<number>();
    let batches = 0;
    for (const round of new Set(preview.draw.matches.map((match) => match.round))) {
        const matches = preview.draw.matches.filter((match) => match.round === round);
        let needsStation = 0;
        for (const { slot, players, sources } of matches) {
            const possibleWinner = sources?.some((source) => sharedSlots.has(source));
            if (possibleWinner || players.some((id) => id !== null && shared.has(id))) {
                sharedSlots.add(slot);
                needsStation++;
            }
        }
        batches += Math.max(
            Math.ceil(matches.length / preview.tableCount),
            Math.ceil(needsStation / Math.max(stations.length, 1))
        );
    }
    const minutes = preview.game === 'checkers' ? 15 : 5;
    return 'Estimated finish · about ' + (batches * minutes) + ' minutes from start at ' + minutes +
        ' minutes per match, allowing for shared stations.';
}
