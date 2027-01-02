import { usePrivateDraft } from '../local/private-turn.ts';
import { seatColours } from '../party/seat-colours.ts';
import type { BoardProps } from '../table-match.ts';
import {
    computePoints,
    squares,
    type Action,
    type Comparison,
    type View
} from './festival-faces.ts';
import './festival-faces.css';

interface FestivalFacesProps extends BoardProps<View, Action, number> {
    readonly lastMove?: string;
}

const features = ['Eye', 'Wink', 'Nose', 'Smile', 'Crown'];
const shapes = [
    <g key="eye">
        <path d="M2 16Q16 -3 30 16Q16 35 2 16Z" fill="white" />
        <circle cx="16" cy="16" r="6" fill="#098a90" />
    </g>,
    <path key="wink" d="M4 10L27 17L4 22M3 26L7 22M2 17H12" fill="none" strokeWidth="3" />,
    <path key="nose" d="M4 22L16 3L28 22Q16 31 4 22Z" fill="#ff9754" />,
    <path key="smile" d="M2 10Q17 18 30 10Q17 38 2 10Z" fill="#f04953" />,
    <path key="crown" d="M6 25L2 8L11 15L16 3L21 15L30 8L26 25Z" fill="#ffcf3e" />
];

export function FestivalFacesBoard(props: FestivalFacesProps) {
    const { position, ended, lastMove, disabled, onTurn, orientation } = props;
    const { side, preview, scores, comparisons, placing } = position;
    const round = Math.min(3, comparisons.length + 1);
    const cells = orientation === 1 ? squares.toReversed() : squares;
    return (
        <div role="group" aria-label="Festival Faces board" className="festival">
            <div className="festival-scores">
                <b>Round {round} of 3</b>
                {scores.map((score, seat) => (
                    <b key={seat} className={'colour' + seat}>{seatColours[seat]} · {score} pts</b>
                ))}
            </div>
            {lastMove && <p>{lastMove}</p>}
            {!ended && preview && (
                <>
                    <p>Remember all five features.</p>
                    <div className="festival-mask" role="group" aria-label="Mask preview">
                        {cells.map((cell) => (
                            <span key={cell}>
                                <Square cell={cell} index={preview.indexOf(cell)} />
                            </span>
                        ))}
                    </div>
                    <button disabled={disabled} onClick={() => onTurn('hide')}>Hide mask</button>
                </>
            )}
            {!ended && placing && (
                <Placement key={round + '-' + side} cells={cells} disabled={disabled} onTurn={onTurn} />
            )}
            {!ended && !placing && !preview && (
                <p>{seatColours[side]} is making a mask. Scores appear after everyone plays.</p>
            )}
            {position.result && <p>{position.result.reason}</p>}
            {comparisons.map((comparison, index) => (
                <details key={index} open={ended && index === comparisons.length - 1}>
                    <summary>Round {index + 1} comparison</summary>
                    <Results {...comparison} />
                </details>
            ))}
        </div>
    );
}

interface PlacementProps extends Pick<FestivalFacesProps, 'onTurn' | 'disabled'> {
    readonly cells: readonly number[];
}

function Placement({ onTurn, disabled, cells }: PlacementProps) {
    const [{ placement }, save] = usePrivateDraft();
    const { mask, selected } = placement ?? { mask: [-1, -1, -1, -1, -1], selected: 0 };

    function select(index: number) {
        save({ placement: { mask, selected: index } });
    }

    function place(cell: number) {
        const occupied = mask.indexOf(cell);
        if (occupied !== -1) {
            select(occupied);
            return;
        }
        const updated = mask.with(selected, cell);
        const next = updated.indexOf(-1);
        save({ placement: { mask: updated, selected: next === -1 ? selected : next } });
    }

    return (
        <>
            <div className="festival-choices">
                {features.map((feature, index) => (
                    <button
                        key={feature}
                        disabled={disabled}
                        aria-pressed={selected === index}
                        onClick={() => select(index)}
                    >
                        {feature}
                    </button>
                ))}
            </div>
            <p aria-live="polite">Place {features[selected]} on an empty square. Select a feature to move it.</p>
            <div className="festival-mask" role="group" aria-label="Your mask">
                {cells.map((cell) => {
                    const index = mask.indexOf(cell);
                    const label = coordinate(cell) + (index === -1 ? '' : ' · ' + features[index]);
                    return (
                        <button key={cell} aria-label={label} disabled={disabled} onClick={() => place(cell)}>
                            <Square cell={cell} index={index} />
                        </button>
                    );
                })}
            </div>
            <button disabled={disabled || mask.includes(-1)} onClick={() => onTurn(mask)}>Submit mask</button>
        </>
    );
}

function Square({ cell, index }: { readonly cell: number; readonly index: number; }) {
    return (
        <>
            <small>{coordinate(cell)}</small>
            {index >= 0 && (
                <>
                    <svg viewBox="0 0 32 32" stroke="#332243" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
                        {shapes[index]}
                    </svg>
                    <b>{features[index]}</b>
                </>
            )}
        </>
    );
}

function coordinate(cell: number) {
    return 'ABCDE'[cell % 5] + (Math.floor(cell / 5) + 1);
}

function Results({ target, masks }: Comparison) {
    return (
        <table>
            <thead>
                <tr>
                    <th>Feature</th>
                    <th>Goal</th>
                    {masks.map((_, seat) => <th key={seat}>{seatColours[seat]}</th>)}
                </tr>
            </thead>
            <tbody>
                {features.map((feature, index) => (
                    <tr key={feature}>
                        <th>{feature}</th>
                        <td>{coordinate(target[index])}</td>
                        {masks.map((mask, seat) => <td key={seat}>{coordinate(mask[index])}</td>)}
                    </tr>
                ))}
                <tr>
                    <th>Points</th>
                    <td>10</td>
                    {masks.map((mask, seat) => <td key={seat}>{computePoints(target, mask)}</td>)}
                </tr>
            </tbody>
        </table>
    );
}
