import { nightGames } from '../../public-description.ts';
import {
    equipmentLabel,
    gameFor,
    reportLabel
} from './cup.ts';
import { isComplete, type DrawMatch } from './draw.ts';
import { entrantLabel } from './entrant-label.ts';
import { estimateFinish } from './estimate-finish.ts';
import { GameBoard } from './game-board.tsx';
import { PhysicalBoard } from './physical-board.tsx';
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
        return (
            <p>
                Check in{' '}
                {view.format === 'knockout' ? 'four or eight' : view.mixedGames ? 'three to eight' : 'two to eight'}
                {' '}
                players and resolve phone requests to preview the draw.
            </p>
        );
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
            {cup && [...cup.assignments, ...cup.finishes].map((assignment) =>
                assignment.physical
                    ? (
                        <PhysicalBoard
                            key={assignment.slot}
                            assignment={assignment}
                            report={assignment.physical}
                            {...props}
                        />
                    )
                    : (
                        <GameBoard
                            key={assignment.slot}
                            assignment={assignment}
                            labels={assignment.players.map((id) => entrantLabel(view, id))}
                            submit={submit}
                        />
                    )
            )}
            <ol className="draw-list" aria-label="Fixtures">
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
    const { cup } = view;
    const active = cup?.assignments.find((entry) => entry.slot === slot);
    const pair = players.map((id, i) =>
        id === null ? 'Winner of ' + (sources?.[i] ?? slot - 1) : entrantLabel(view, id)
    );
    const draw = cup ?? view.preview;
    const waiting = cup && !active && !isComplete(match) && !players.includes(null);

    return (
        <li>
            <div>
                <small>{round} · Match {slot}{attempt > 1 ? ' · Attempt ' + attempt : ''}</small>
                {draw?.mixedGames && <small>· {nightGames[gameFor(draw, match)]}</small>}
                <p>{pair.join(' vs ')}</p>
                {match.drawn && <strong>Draw{match.evidence === 'physical' ? ' · Physical board' : ''}</strong>}
                {winner !== null && (
                    <strong>
                        Won · {entrantLabel(view, winner)}
                        {match.evidence === 'physical' ? ' · Physical board' : ''}
                    </strong>
                )}
                {active && (
                    <strong>
                        Table {active.table} · {equipmentLabel(active)} · {active.physical
                            ? reportLabel(active.physical)
                            : active.view.paused
                            ? 'Paused'
                            : active.ready.length === 2
                            ? 'Live'
                            : 'Called'}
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

            {waiting && <CallOptions view={view} organizer={organizer} submit={submit} match={match} />}
        </li>
    );
}

function CallOptions({ view, organizer, submit, match }: BracketProps & { readonly match: DrawMatch; }) {
    const { slot, attempt, players } = match;
    const { cup, stations, entrants } = view;
    if (!cup) {
        return null;
    }
    if (cup.assignments.some((entry) => entry.players.some((id) => players.includes(id)))) {
        return <span>Waiting for players</span>;
    }
    if (cup.assignments.length >= cup.tableCount) {
        return <span>Waiting for a table</span>;
    }
    const available = stations.filter((station) => !cup?.assignments.some((entry) => entry.station === station));
    const phones = players.every((id) => entrants.some((player) => player.id === id && player.personal));

    return (
        <>
            {!available.length && !phones && (
                <span>
                    {stations.length
                        ? 'Waiting for a shared station'
                        : 'Use a physical board or pair a shared station.'}
                </span>
            )}
            {organizer
                ? (
                    <div className="night-actions">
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
                        <button onClick={() => submit({ type: 'physical', slot, attempt })}>
                            Call match {slot} · Physical board
                        </button>
                    </div>
                )
                : <span>Waiting for a call</span>}
        </>
    );
}
