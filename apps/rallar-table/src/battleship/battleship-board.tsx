import { useLayoutEffect, useState } from 'react';

import { usePrivateDraft } from '../local/private-turn.ts';
import type { BoardProps } from '../table-match.ts';
import type { Action, View } from './battleship.ts';
import {
    canPlace,
    coordinate,
    createFleet,
    shipCells,
    ships,
    waters
} from './fleet.ts';
import './battleship.css';

interface ChartLayout {
    readonly cells: readonly number[];
    readonly ticks: readonly number[];
    readonly reversed: boolean;
}

const ticks = waters.slice(0, 10);
const fixed: ChartLayout = { cells: waters, ticks, reversed: false };
const turned: ChartLayout = { cells: waters.toReversed(), ticks: ticks.toReversed(), reversed: true };

function shotMarks(shots: View['shots']) {
    return new Map(shots.map(({ cell, mark }) => [cell, mark]));
}

export function BattleshipBoard({ position, ended, disabled, onTurn, orientation }: BoardProps<View, Action, number>) {
    const [{ home = false }, save] = usePrivateDraft();
    const layout = orientation === 1 ? turned : fixed;
    const { settingUp, fleet, shots, incoming } = position;
    if (settingUp && !fleet.length && !ended) {
        return <Deployment layout={layout} disabled={disabled} deploy={onTurn} />;
    }
    const own = settingUp || home;
    const visibleShots = own ? incoming : shots;
    const marks = shotMarks(visibleShots);
    return (
        <div className="naval">
            {settingUp
                ? <p>{ended ? 'Match over' : 'Fleet deployed · Waiting for the other fleet'}</p>
                : (
                    <div className="naval-switch">
                        <button aria-pressed={!home} onClick={() => save({ home: false })}>Target waters</button>
                        <button aria-pressed={home} onClick={() => save({ home: true })}>Your fleet</button>
                    </div>
                )}
            {own
                ? <FleetGrid layout={layout} fleet={fleet} marks={marks} />
                : <ShotChart layout={layout} name="Target waters" marks={marks} disabled={disabled} onTurn={onTurn} />}
            <div className="naval-key">
                <span>
                    <Pin mark="Miss" /> Miss
                </span>
                <span>
                    <Pin mark="Hit" /> Hit
                </span>
                <span>
                    <Pin mark="Sunk" /> {visibleShots.filter((shot) => shot.mark === 'Sunk').length}/{ships.length} sunk
                </span>
            </div>
        </div>
    );
}

interface ShotChartProps {
    readonly layout: ChartLayout;
    readonly name: string;
    readonly marks: ReadonlyMap<number, View['shots'][number]['mark']>;
    readonly disabled: boolean;
    readonly onTurn?: (cell: number) => void;
}

function ShotChart({ name, layout, marks, disabled, onTurn }: ShotChartProps) {
    return (
        <Chart ticks={layout.ticks} name={name}>
            {layout.cells.map((cell) => {
                const mark = marks.get(cell);
                return (
                    <button
                        key={cell}
                        disabled={disabled || !!mark}
                        aria-label={mark ? coordinate(cell) + ' ' + mark : (onTurn ? 'Fire ' : '') + coordinate(cell)}
                        onClick={() => onTurn?.(cell)}
                    >
                        <Pin mark={mark} />
                    </button>
                );
            })}
        </Chart>
    );
}

interface PublicWatersProps {
    readonly position: Omit<View, 'fleet'>;
    readonly ended: boolean;
}

export function PublicWaters({ position, ended }: PublicWatersProps) {
    const [gold, showGold] = useState(false);
    if (position.settingUp) {
        return ended ? null : <p role="status">Deploying fleets</p>;
    }
    const shots = gold ? position.incoming : position.shots;
    const marks = shotMarks(shots);
    return (
        <div className="naval">
            <div className="naval-switch">
                <button aria-pressed={!gold} onClick={() => showGold(false)}>Navy shots</button>
                <button aria-pressed={gold} onClick={() => showGold(true)}>Gold shots</button>
            </div>
            <ShotChart layout={fixed} name={gold ? 'Gold shots' : 'Navy shots'} marks={marks} disabled />
        </div>
    );
}

interface DeploymentProps {
    readonly layout: ChartLayout;
    readonly disabled: boolean;
    readonly deploy: (fleet: readonly number[]) => void;
}

function Deployment({ layout, disabled, deploy }: DeploymentProps) {
    const [draft, save] = usePrivateDraft();
    const [initial] = useState(() => {
        if (draft.deployment) {
            return draft.deployment;
        }
        const fleet = createFleet(Math.random);
        return { fleet, ship: 0, vertical: fleet[0] >= 100 };
    });
    const deployment = draft.deployment ?? initial;
    const { fleet, ship, vertical } = deployment;
    useLayoutEffect(() => {
        if (!draft.deployment) {
            save({ deployment: initial });
        }
    }, [draft.deployment, save, initial]);
    const [error, setError] = useState('');
    function edit(next: typeof deployment) {
        save({ deployment: next });
        setError('');
    }
    function select(index: number, next = fleet) {
        edit({ ship: index, fleet: next, vertical: next[index] >= 100 });
    }
    function place(cell: number) {
        const bow = vertical ? cell + 100 : cell;
        if (!canPlace(fleet, ship, bow)) {
            setError('Choose clear water with room for ' + ships[ship].length + ' squares.');
            return;
        }
        edit({ ...deployment, fleet: fleet.with(ship, bow) });
    }
    return (
        <FleetEditor
            {...{ layout, disabled, deploy, fleet, ship, vertical, error, select, place }}
            rotate={() => edit({ ...deployment, vertical: !vertical })}
        />
    );
}

interface FleetEditorProps extends DeploymentProps {
    readonly fleet: readonly number[];
    readonly ship: number;
    readonly vertical: boolean;
    readonly error: string;
    select(index: number, next?: readonly number[]): void;
    place(cell: number): void;
    rotate(): void;
}

function FleetEditor(
    { layout, disabled, deploy, fleet, ship, vertical, error, select, place, rotate }: FleetEditorProps
) {
    const direction = vertical ? (layout.reversed ? 'up' : 'down') : (layout.reversed ? 'left' : 'right');
    const arrows = { up: '↑', down: '↓', left: '←', right: '→' };
    return (
        <div className="naval">
            <div className="naval-tools">
                <select aria-label="Ship" value={ship} onChange={(event) => select(Number(event.currentTarget.value))}>
                    {ships.map(({ name, length }, index) => (
                        <option key={name} value={index}>{name + ' · ' + length}</option>
                    ))}
                </select>
                <button aria-label="Rotate" onClick={rotate}>Rotate {arrows[direction]}</button>
                <button onClick={() => select(ship, createFleet(Math.random))}>Shuffle fleet</button>
            </div>
            <p aria-live="polite">
                {error ||
                    'Tap where the ' + ships[ship].name + ' should start, pointing ' + direction +
                        '.'}
            </p>
            <FleetGrid layout={layout} fleet={fleet} selected={ship} place={place} />
            <button className="primary" disabled={disabled} onClick={() => deploy(fleet)}>Deploy fleet</button>
        </div>
    );
}

interface FleetGridProps {
    readonly layout: ChartLayout;
    readonly fleet: readonly number[];
    readonly marks?: ReadonlyMap<number, View['shots'][number]['mark']>;
    readonly selected?: number;
    readonly place?: (cell: number) => void;
}

function FleetGrid({ layout, fleet, marks, selected, place }: FleetGridProps) {
    const cells = fleet.map(shipCells);
    return (
        <Chart ticks={layout.ticks} name="Your fleet">
            {layout.cells.map((cell) => {
                const ship = cells.findIndex((points) => points.includes(cell));
                const mark = marks?.get(cell);
                const label = coordinate(cell) + ' ' + (ships[ship]?.name ?? 'Water') + (mark ? ' ' + mark : '');
                return (
                    <button key={cell} disabled={!place} aria-label={label} onClick={() => place?.(cell)}>
                        {ship >= 0 && cells[ship][0] === cell && (
                            <Hull
                                angle={(fleet[ship] >= 100 ? 90 : 0) + (layout.reversed ? 180 : 0)}
                                length={cells[ship].length}
                                selected={ship === selected}
                            />
                        )}
                        <Pin mark={mark} />
                    </button>
                );
            })}
        </Chart>
    );
}

function Hull(
    { angle, length, selected }: { readonly angle: number; readonly length: number; readonly selected: boolean; }
) {
    const span = length * 100 + '%';
    const width = length * 40;
    return (
        <svg
            aria-hidden="true"
            className={selected ? 'hull selected' : 'hull'}
            style={{ width: span, transform: 'rotate(' + angle + 'deg)' }}
            viewBox={'0 0 ' + width + ' 40'}
        >
            <path
                d={'M 5 7 H ' + (width - 30) + ' Q ' + (width - 12) + ' 8 ' + (width - 3) + ' 20 Q ' + (width - 12) +
                    ' 32 ' + (width - 30) + ' 33 H 5 Z'}
                stroke="#091c29"
                strokeWidth="2"
            />
            <rect x={width / 2 - 14} y="11" width="27" height="18" rx="3" fill="#324a56" />
            <rect x={width / 2 - 11} y="13" width="15" height="12" rx="2" fill="#7593a1" />
            {[15, width - 21].map((x) => <circle key={x} cx={x} cy="20" r="5" fill="#314e58" stroke="#fff9" />)}
        </svg>
    );
}

interface ChartProps {
    readonly name: string;
    readonly ticks: readonly number[];
    readonly children: React.ReactNode;
}

function Chart({ name, ticks, children }: ChartProps) {
    return (
        <div className="naval-chart" role="group" aria-label={name}>
            <div className="naval-columns">{ticks.map((i) => <span key={i}>{i + 1}</span>)}</div>
            <div className="naval-rows">
                {ticks.map((i) => <span key={i}>{coordinate(i * 10)[0]}</span>)}
            </div>
            <div className="naval-cells">{children}</div>
        </div>
    );
}

function Pin({ mark }: { readonly mark?: View['shots'][number]['mark']; }) {
    return mark ? <i className={'naval-pin ' + mark} aria-hidden="true">{mark === 'Sunk' ? '★' : ''}</i> : null;
}
