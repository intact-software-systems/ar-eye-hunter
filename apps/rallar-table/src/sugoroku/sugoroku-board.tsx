import { useState } from 'react';

import { BoardViewport } from '../board/board-viewport.tsx';
import type { BoardProps } from '../table-match.ts';
import {
    colours,
    computeArrival,
    detours,
    gates,
    inns,
    summit,
    type Action,
    type Position
} from './sugoroku.ts';
import './sugoroku.css';

const trail = Array.from({ length: summit + 1 }, (_, stop) => {
    const row = Math.floor(stop / 5);
    const column = row % 2 ? 4 - stop % 5 : stop % 5;
    const x = 60 + 120 * column;
    const y = 540 - 99 * row + (column % 2 === 0 ? 7 : -7);
    return { stop, x, y };
});

const routes = ['river', 'ridge'] as const;

export function SugorokuBoard(
    { position, disabled, ended, onTurn, orientation }: BoardProps<Position, Action, number>
) {
    const [zoom, setZoom] = useState(false);
    const { side, stops, die, choosing, resting } = position;
    const choices = choosing && !ended
        ? routes.map((route) => ({ route, ...computeArrival(stops[side], die, route) }))
        : [];
    return (
        <div className="sugoroku" role="group" aria-label="Sugoroku board">
            <div className="race-tools" aria-live="polite">
                {choosing && <b>{colours[side]} rolled {die}</b>}
                {!ended && !choosing && (
                    <button
                        disabled={disabled}
                        onClick={(event) => {
                            if (event.detail < 2) {
                                onTurn('roll');
                            }
                        }}
                    >
                        Roll die
                    </button>
                )}
                {choices.map(({ route, label }) => (
                    <button
                        key={route}
                        disabled={disabled}
                        onClick={(event) => {
                            if (event.detail < 2) {
                                onTurn(route);
                            }
                        }}
                    >
                        {label}
                    </button>
                ))}
                <button onClick={() => setZoom(!zoom)}>{zoom ? 'Fit board' : 'Zoom in'}</button>
            </div>
            <BoardViewport className={zoom ? 'journey zoom' : 'journey'}>
                <Journey
                    position={position}
                    targets={choices.map((choice) => choice.stop)}
                    turned={orientation === 1}
                />
            </BoardViewport>
            <div className="race-progress">
                {stops.map((stop, seat) => (
                    <span key={seat}>
                        <i className={'colour' + seat} />
                        {colours[seat]} {stop}
                        {resting[seat] ? ' · resting' : ''}
                    </span>
                ))}
            </div>
        </div>
    );
}

interface JourneyProps {
    readonly turned: boolean;
    readonly position: Position;
    readonly targets: readonly number[];
}

function Journey({ position, targets, turned }: JourneyProps) {
    return (
        <svg
            viewBox="0 0 600 600"
            role="img"
            aria-label={'Ridge gates at ' + gates.join(' and ') + '. Inns at ' + inns.join(', ') + '. Detours at ' +
                detours.join(', ') + '. Summit 24.'}
        >
            <g transform={turned ? 'rotate(180 300 300)' : undefined}>
                {trail.slice(1).map((point) => <Paths key={point.stop} {...point} />)}
            </g>
            {trail.map(({ stop, x, y }) => (
                <g key={stop} transform={`translate(${turned ? 600 - x : x} ${turned ? 600 - y : y})`}>
                    <Stop stop={stop} position={position} target={targets.includes(stop)} />
                </g>
            ))}
        </svg>
    );
}

function Paths({ stop, x, y }: typeof trail[number]) {
    const previous = trail[stop - 1];
    const horizontal = previous.x !== x;
    const middleX = (x + previous.x) / 2;
    const middleY = (y + previous.y) / 2;
    return (
        <g fill="none" strokeWidth="8">
            <path
                d={`M${previous.x} ${previous.y} Q${middleX - (horizontal ? 0 : 22)} ${
                    middleY - (horizontal ? 22 : 0)
                } ${x} ${y}`}
                stroke="#f2ba73"
            />
            <path
                d={`M${previous.x} ${previous.y} Q${middleX + (horizontal ? 0 : 22)} ${
                    middleY + (horizontal ? 22 : 0)
                } ${x} ${y}`}
                stroke="#b9f5ee"
            />
        </g>
    );
}

interface StopProps {
    readonly position: Position;
    readonly target: boolean;
    readonly stop: number;
}

function Stop({ position, target, stop }: StopProps) {
    const travellers = position.stops.flatMap((current, seat) => current === stop ? [seat] : []);
    const label = stop === 0
        ? 'Port'
        : stop === summit
        ? 'Summit'
        : gates.includes(stop)
        ? 'Gate'
        : inns.includes(stop)
        ? 'Inn'
        : detours.includes(stop)
        ? '−3'
        : '';
    return (
        <g textAnchor="middle" fontWeight="800" fill="#1a3a41">
            <circle r="39" fill={target ? '#ffdb5a' : '#fff1cd'} stroke="#804428" strokeWidth="3" />
            {position.last === stop && <circle r="35" fill="none" stroke="#1a3a41" strokeWidth="4" />}
            {target && <circle r="44" fill="none" stroke="#62205a" strokeDasharray="10 4" strokeWidth="5" />}
            <text y={label ? 1 : 9} fontSize="29">{stop}</text>
            <text y="20" fontSize={stop === summit ? 14 : 17} fill="#943617">{label}</text>
            {travellers.map((seat, index) => (
                <g key={seat} transform={`translate(${(index - (travellers.length - 1) / 2) * 24} 33)`}>
                    <circle r="14" className={'colour' + seat} stroke="white" strokeWidth="2" />
                    <text y="6" fill="white" fontSize="18">{colours[seat][0]}</text>
                </g>
            ))}
        </g>
    );
}
