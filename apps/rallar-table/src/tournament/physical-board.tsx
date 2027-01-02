import { useState } from 'react';

import { nightGames } from '../../public-description.ts';
import type { Seat } from '../table-match.ts';
import {
    physicalStatus,
    reportLabel,
    type AssignmentView,
    type PhysicalReport
} from './cup.ts';
import { entrantLabel } from './entrant-label.ts';
import type { TournamentView } from './roster.ts';
import type { TournamentActions } from './use-tournament.ts';

interface PhysicalProps extends TournamentActions {
    readonly view: TournamentView;
    readonly assignment: AssignmentView;
    readonly report: PhysicalReport;
}

export function PhysicalBoard(props: PhysicalProps) {
    const { assignment, view, report, organizer, submit } = props;
    const { slot, attempt, players, table, allowed } = assignment;

    return (
        <section id={'match-table-' + table} tabIndex={-1} aria-label={'Table ' + table} className="physical-board">
            <h2>Table {table} · Physical board · {nightGames[assignment.view.game]}</h2>
            <p>{players.map((id) => entrantLabel(view, id)).join(' vs ')}</p>
            <strong>{reportLabel(report)}</strong>
            <p>Record each player’s own report. A disagreement keeps the match open.</p>
            {allowed.map((seat) => <Report key={slot + '-' + attempt + '-' + seat} {...props} seat={seat} />)}
            {organizer && report.needsWitness && physicalStatus(report) === 'agreed' && (
                <button onClick={() => submit({ type: 'witness', slot, attempt })}>
                    Witness agreement
                </button>
            )}
        </section>
    );
}

function Report({ view, assignment, report, submit, seat }: PhysicalProps & { readonly seat: Seat; }) {
    const { slot, attempt, players } = assignment;
    const name = entrantLabel(view, players[seat]);
    const [choice, choose] = useState('');
    const recorded = report.reports[seat];
    return (
        <div className="night-actions">
            <label>
                {name} reports
                <select value={choice} onChange={(event) => choose(event.target.value)}>
                    <option value="">Choose result</option>
                    {players.map((id) => <option key={id} value={id}>{entrantLabel(view, id)} won</option>)}
                    <option value="draw">Draw</option>
                </select>
            </label>
            <button
                disabled={!choice || choice === String(recorded)}
                onClick={() =>
                    submit({
                        type: 'report',
                        slot,
                        attempt,
                        seat,
                        outcome: choice === 'draw' ? 'draw' : Number(choice)
                    })}
            >
                Record {name}
            </button>
            {recorded !== null && (
                <small>Recorded · {recorded === 'draw' ? 'Draw' : entrantLabel(view, recorded) + ' won'}</small>
            )}
        </div>
    );
}
