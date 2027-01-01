import { useState } from 'react';

import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import {
    destinations,
    type Action,
    type Position
} from './chinese-checkers.ts';
import {
    centres,
    enamel,
    goal,
    holes,
    names,
    starts
} from './star.ts';
import './chinese-checkers.css';

interface ChineseCheckersBoardProps extends BoardProps<Position, Action, number> {
    readonly watching?: boolean;
}

export function ChineseCheckersBoard(
    { position, seat, onTurn, disabled, ended, onActionPending, watching, orientation }: ChineseCheckersBoardProps
) {
    const [selected, setSelected] = useState<number>();
    const camps = starts(position.count);
    const turned = orientation === 1;
    // The holes run left to right, top to bottom, so reversing the list turns the star.
    const order = holes.map((_, i) => turned ? holes.length - 1 - i : i);
    const pieces = order.map((index) => camps[position.board[index]] ?? -1);
    const { canvas, visible } = useBoardScene(pieces, loadScene);
    const options = disabled ? [] : holes.map((_, i) => destinations(position, i));
    const from = selected !== undefined && options[selected]?.length ? selected : undefined;
    const choices = from === undefined ? options.flatMap((moves, i) => moves.length ? [i] : []) : options[from];
    function choose(index: number) {
        if (from !== undefined && choices.includes(index)) {
            setSelected(undefined);
            onActionPending?.(false);
            onTurn({ from, to: index });
        }
        else {
            setSelected(index !== from ? index : undefined);
            onActionPending?.(index !== from);
        }
    }
    return (
        <div className="star-race" role="group" aria-label="Chinese Checkers board">
            <div className="board-frame">
                <div className="board">
                    <Star goalCamp={watching ? undefined : goal(position.count, seat)} turned={turned} />
                    <canvas ref={canvas} hidden={!visible} aria-hidden="true" />
                    {order.map((index, slot) => (
                        <Marble
                            key={index}
                            index={index}
                            piece={pieces[slot]}
                            centre={centres[slot]}
                            flat={!visible}
                            choose={choose}
                            selected={index === from}
                            selectable={!!options[index]?.length}
                            destination={from !== undefined && choices.includes(index)}
                        />
                    ))}
                </div>
            </div>
            {!watching && !ended && <TurnGuide disabled={disabled} from={from} choices={choices} choose={choose} />}
        </div>
    );
}

interface TurnGuideProps {
    readonly disabled: boolean;
    readonly from: number | undefined;
    readonly choices: readonly number[];
    readonly choose: (index: number) => void;
}

function TurnGuide({ disabled, from, choices, choose }: TurnGuideProps) {
    return (
        <>
            <div className="star-guide" aria-live="polite">
                {disabled
                    ? 'Your goal has a bright border'
                    : from === undefined
                    ? 'Choose a marble'
                    : 'From ' + holes[from].label + ' · Choose a landing'}
            </div>

            {!disabled && (
                <div className="star-choices">
                    {from !== undefined && <button onClick={() => choose(from)}>Cancel</button>}
                    {choices.map((index) => (
                        <button onClick={() => choose(index)} key={index}>{holes[index].label}</button>
                    ))}
                </div>
            )}
        </>
    );
}

interface MarbleProps {
    readonly centre: typeof centres[number];
    readonly index: number;
    readonly piece: number;
    readonly selected: boolean;
    readonly selectable: boolean;
    readonly destination: boolean;
    readonly flat: boolean;
    readonly choose: (index: number) => void;
}

function Marble({ index, piece, selected, selectable, destination, flat, choose, centre }: MarbleProps) {
    const { x, y } = centre;
    const name = piece === -1 ? 'Empty' : names[piece];
    const label = destination ? 'Move to' : selectable ? 'Select' : name;
    return (
        <button
            className={'marble ' + (destination ? 'landing' : selectable ? 'available' : '')}
            data-label={holes[index].label}
            aria-label={label + ' ' + holes[index].label}
            aria-pressed={selected}
            disabled={!destination && !selectable}
            style={{ left: 50 + x * 100 / 15 + '%', top: 50 + y * 100 / 15 + '%' }}
            onClick={() => choose(index)}
        >
            {flat && piece !== -1 && <span style={{ backgroundColor: enamel[piece] }} />}
        </button>
    );
}

interface StarProps {
    readonly goalCamp: number | undefined;
    readonly turned: boolean;
}

function Star({ goalCamp, turned }: StarProps) {
    return (
        <svg aria-hidden="true" viewBox="-7.5 -7.5 15 15">
            <polygon
                fill="#f1c488"
                points="0,-7.45 2.15,-3.72 6.45,-3.72 4.3,0 6.45,3.72 2.15,3.72 0,7.45 -2.15,3.72 -6.45,3.72 -4.3,0 -6.45,-3.72 -2.15,-3.72"
            />
            {enamel.map((colour, camp) => (
                <path
                    key={camp}
                    transform={'rotate(' + (camp * 60 + (turned ? 180 : 0)) + ')'}
                    d="M-2.02 4 L2.02 4 L0 7.42Z"
                    fill={colour}
                    stroke={camp === goalCamp ? '#fffad4' : '#482509'}
                    strokeWidth={camp === goalCamp ? .16 : .04}
                />
            ))}
            {centres.map(({ x, y }, i) => (
                <circle key={i} cx={x} cy={y} r=".32" fill="url(#hole)" stroke="#ffd08b" strokeWidth=".04" />
            ))}
            <defs>
                <linearGradient id="hole" x2="0.25" y2="1">
                    <stop stopColor="#33160d" />
                    <stop offset=".5" stopColor="#8d522e" />
                    <stop offset="1" stopColor="#d89c61" />
                </linearGradient>
            </defs>
        </svg>
    );
}

async function loadScene() {
    const { MarbleScene } = await import('./marble-scene.ts');
    return (canvas: HTMLCanvasElement) => new MarbleScene(canvas);
}
