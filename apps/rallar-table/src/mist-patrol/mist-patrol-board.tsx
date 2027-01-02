import { useState } from 'react';

import { usePrivateDraft } from '../local/private-turn.ts';
import type { BoardProps } from '../table-match.ts';
import {
    colours,
    computeMoves,
    deployments,
    roles,
    type Move,
    type View
} from './mist-patrol.ts';
import { beacons, cells } from './valley.ts';
import './mist-patrol.css';

interface PatrolProps extends BoardProps<View, string, number> {
    readonly lastMove?: string;
}

export function MistPatrolBoard(props: PatrolProps) {
    const { position, lastMove } = props;
    const [zoom, setZoom] = useState(false);
    const displayedTurn = position.result ? position.turn - 1 : position.turn;
    return (
        <div role="group" aria-label="Mist Patrol board" className="mist" data-zoom={zoom}>
            <div className="mist-tools">
                <b>{displayedTurn < 2 ? 'Private deployment' : 'Round ' + Math.floor(displayedTurn / 2) + ' / 20'}</b>
                <button onClick={() => setZoom(!zoom)}>{zoom ? 'Fit board' : 'Zoom in'}</button>
            </div>
            {lastMove && <div>{lastMove}</div>}
            {position.result && <div>{position.result.reason}</div>}
            <PatrolTurn key={position.turn} {...props} />
        </div>
    );
}

function PatrolTurn({ position, seat, disabled, ended, onTurn, orientation }: PatrolProps) {
    const [{ patrol }, save] = usePrivateDraft();
    const { formation, selected, scout } = patrol ?? { formation: 0, selected: undefined, scout: false };
    const preview = position.turn < 2 && position.side === seat && !disabled && !ended;
    const moves = computeMoves(position);
    const options = moves.filter((move) => move.from === selected);
    const targets = disabled ? [] : options.filter((move) => move.scout === scout);
    const order = deployments[formation];
    const indexes = cells.map((_, index) => 12 - 3 * Math.floor(index / 3) + index % 3);
    const holder = position.board[beacons[0]]?.seat;
    const claim = holder !== undefined && position.board[beacons[1]]?.seat === holder;
    function choose(cell: number) {
        const target = targets.find((move) => move.to === cell);
        if (target) {
            onTurn(target.action);
            return;
        }
        save({ patrol: { formation, selected: selected === cell ? undefined : cell, scout: false } });
    }
    return (
        <>
            {!ended && claim && <b>{colours[holder]} holds both · break the hold now!</b>}
            {preview && (
                <div className="mist-tools">
                    <span>Choose your row · {formation + 1}/6</span>
                    <button
                        onClick={() =>
                            save({ patrol: { formation: (formation + 1) % deployments.length, selected, scout } })}
                    >
                        Change formation
                    </button>
                    <button onClick={() => onTurn('deploy ' + order)}>Deploy patrol</button>
                </div>
            )}
            {!disabled && position.turn >= 2 && (
                <MoveChoice
                    options={options}
                    scout={scout}
                    setScout={(scout) => save({ patrol: { formation, selected, scout } })}
                />
            )}
            <div className="mist-grid">
                {(orientation === 1 ? indexes.reverse() : indexes).map((cell) => (
                    <PatrolCell
                        key={cell}
                        cell={cell}
                        position={position}
                        choose={choose}
                        target={targets.find((move) => move.to === cell)}
                        preview={preview ? order : undefined}
                        selected={selected === cell}
                        enabled={!disabled && moves.some((move) => move.from === cell)}
                    />
                ))}
            </div>
            {!disabled && position.turn >= 2 && <small>Lark beats Reed · Reed beats Tide · Tide beats Lark</small>}
        </>
    );
}

interface MoveChoiceProps {
    readonly options: readonly Move[];
    readonly scout: boolean;
    setScout(scout: boolean): void;
}

function MoveChoice({ options, scout, setScout }: MoveChoiceProps) {
    return (
        <div className="mist-tools" aria-live="polite">
            {!options.length
                ? 'Choose a unit to step or scout'
                : scout
                ? 'Scout a marked rival'
                : 'Step to a marked square'}
            {options.some((move) => move.scout) && (
                <button aria-pressed={scout} onClick={() => setScout(!scout)}>
                    {scout ? 'Step' : 'Scout'}
                </button>
            )}
        </div>
    );
}

interface CellProps {
    readonly cell: number;
    readonly position: View;
    readonly target: Move | undefined;
    readonly preview: string | undefined;
    readonly selected: boolean;
    readonly enabled: boolean;
    choose(cell: number): void;
}

function PatrolCell({ cell, position, target, preview, selected, enabled, choose }: CellProps) {
    const { side, board } = position;
    const letter = preview?.[cell - side * 12];
    const unit = letter
        ? { seat: side, role: roles.find((role) => role.startsWith(letter)), revealed: false }
        : board[cell];
    const beacon = beacons.includes(cell);
    const verb = target?.scout ? 'Scout' : target ? 'Step' : '';
    const identity = unit
        ? colours[unit.seat] + ' ' + (unit.role ?? 'hidden') + (unit.revealed ? ' revealed' : '')
        : 'empty';
    return (
        <button
            aria-label={[cells[cell], beacon ? 'beacon' : '', identity, verb].filter(Boolean).join(' ')}
            aria-pressed={selected}
            disabled={!enabled && !target}
            data-beacon={beacon}
            data-target={!!target}
            onClick={() => choose(cell)}
        >
            <span>{cells[cell]} {beacon ? '✦' : ''} {verb}</span>
            {unit && (
                <b className={'colour' + unit.seat}>
                    {colours[unit.seat][0]} · {unit.role ?? '?'} {unit.revealed ? '◉' : unit.role ? '○' : ''}
                </b>
            )}
        </button>
    );
}
