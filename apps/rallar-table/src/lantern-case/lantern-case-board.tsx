import { usePrivateDraft } from '../local/private-turn.ts';
import { seatColours } from '../party/seat-colours.ts';
import { toSeatRows } from '../party/to-seat-rows.ts';
import type { BoardProps } from '../table-match.ts';
import {
    categories,
    choices,
    leads,
    toConclusion,
    toStory,
    type Evidence
} from './evidence.ts';
import { type Action, type View } from './lantern-case.ts';
import './lantern-case.css';

interface LanternProps extends BoardProps<View, Action, number> {
    readonly lastMove?: string;
    readonly watching?: boolean;
}

const sources = [
    'Who went where',
    'Where each relic went',
    'Who carried each relic',
    'Rule out a witness',
    'Rule out a place',
    'Rule out a relic'
];

export function LanternCaseBoard(props: LanternProps) {
    const { position, ended, lastMove, watching, seat } = props;
    const { records, notes, side, answer, correct } = position;
    const playing = !watching && !ended && !records[seat]?.sealed;
    return (
        <div className="lantern-case" role="group" aria-label="Lantern Case board">
            <div className="lantern-roster">
                {toSeatRows(records, props.orientation).map(([seat, { count, sealed }]) => (
                    <b key={seat} className={'colour' + seat}>
                        {seatColours[seat]} · {count}
                        {correct.length ? correct[seat] ? ' ✓ Correct' : ' ✕ Miss' : sealed ? ' sealed' : ' / 6'}
                    </b>
                ))}
            </div>
            {lastMove && <div>{lastMove}</div>}
            {answer !== undefined && (
                <div className="lantern-finish">
                    <b>Case closed</b>
                    <p>{toStory(answer).map((choice, index) => choices[index][choice]).join(' · ')}</p>
                    {position.result?.reason}
                </div>
            )}
            {answer === undefined && !ended && (
                <>
                    {playing && <Notes notes={notes} />}
                    {playing && seat === side
                        ? <Investigation key={seat + '-' + notes.length} {...props} />
                        : <p>{seatColours[side]} is investigating. Conclusions open together.</p>}
                </>
            )}
        </div>
    );
}

function Notes({ notes }: { readonly notes: readonly Evidence[]; }) {
    return (
        <section className="lantern-notes" aria-label="Private notes">
            <b>{notes.length ? 'Your evidence' : 'Who returned the lantern, where and with what?'}</b>
            {notes.map(({ lead, values }) => (
                <div key={lead}>
                    <b>{leads[lead]}</b>
                    {lead < 3
                        ? values.map((value, index) => choices[lead][index] + ' → ' + choices[(lead + 1) % 3][value])
                            .join(' · ')
                        : 'Exclude ' + choices[lead - 3][values[0]]}
                </div>
            ))}
        </section>
    );
}

function Investigation({ position, onTurn, disabled }: LanternProps) {
    const [{ conclusion: parts = [-1, -1, -1] }, save] = usePrivateDraft();
    const remaining = leads.filter((_, lead) => !position.notes.some((note) => note.lead === lead));
    return (
        <>
            {remaining.length > 0 && (
                <>
                    <b>Inspect one lead</b>
                    <div className="lantern-leads">
                        {remaining.map((name) => {
                            const index = leads.indexOf(name);
                            return (
                                <button
                                    key={name}
                                    aria-label={'Inspect ' + name}
                                    disabled={disabled}
                                    onClick={() => onTurn(index)}
                                >
                                    <b>{name}</b>
                                    <span>{sources[index]}</span>
                                </button>
                            );
                        })}
                    </div>
                </>
            )}
            <b>{remaining.length ? 'Or seal your conclusion' : 'All leads checked · seal your conclusion'}</b>
            {categories.map((category, index) => (
                <div key={category} role="group" aria-label={category} className="lantern-choices">
                    <span>{category}</span>
                    {choices[index].map((name, choice) => (
                        <button
                            key={name}
                            disabled={disabled}
                            aria-pressed={parts[index] === choice}
                            onClick={() => save({ conclusion: parts.with(index, choice) })}
                        >
                            {name}
                        </button>
                    ))}
                </div>
            ))}
            <button
                className="lantern-seal"
                disabled={disabled || parts.includes(-1)}
                onClick={() => onTurn(toConclusion(parts))}
            >
                Seal conclusion
            </button>
            <small>Final choice · fewest leads among correct answers wins.</small>
        </>
    );
}
