import { createContext, useContext, useState, type ReactNode } from 'react';

import type { SwimPoint } from '../play/swimming/swim.ts';
import type { WorldObject } from '../world/fjord-world.ts';

interface Selection {
    readonly selected: number | undefined;
    readonly select: (index: number | undefined) => void;
}

export const LoopSelection = createContext<Selection | undefined>(undefined);

export function LoopEditor({ children }: { readonly children: ReactNode; }) {
    const [selected, select] = useState<number>();
    return <LoopSelection.Provider value={{ selected, select }}>{children}</LoopSelection.Provider>;
}

const directions = [
    { label: 'Add left', x: -1, z: 0 },
    { label: 'Add right', x: 1, z: 0 },
    { label: 'Away', x: 0, z: -1 },
    { label: 'Closer', x: 0, z: 1 },
    { label: 'Dive', x: 0, z: 0 },
    { label: 'Rise', x: 0, z: 0 }
];

interface PathProps extends Omit<LoopProps, 'clear'> {
    readonly editing: boolean;
    readonly setEditing: (open: boolean) => void;
    readonly undo: () => void;
}

interface LoopProps {
    readonly fish: WorldObject;
    readonly route: readonly SwimPoint[];
    readonly undo: (() => void) | undefined;
    readonly change: (route: readonly SwimPoint[]) => void;
    readonly clear: (() => void) | undefined;
}

export function SwimPath({ fish, route, change, undo, editing, setEditing }: PathProps) {
    if (!editing) {
        return <button onClick={() => setEditing(true)}>Set swim path</button>;
    }
    function clear() {
        change([]);
        setEditing(false);
    }
    return <SwimLoop fish={fish} route={route} change={change} clear={clear} undo={route.length ? undo : undefined} />;
}

export function SwimLoop({ fish, route, change, clear, undo }: LoopProps) {
    const last = route.at(-1) ?? { x: fish.x, z: fish.z, depth: .12 };
    const full = route.length >= 32;
    return (
        <fieldset>
            <legend>Swim loop · {route.length}/32 points</legend>
            <div className="row">
                <PathMap fish={fish} route={route} />
                <span>
                    {full ? 'Remove the last point to add another.' : 'Tap to add.'}{' '}
                    Drag a point or select it and tap to move. Depth {last.depth} m
                </span>
            </div>
            <div className="row">
                {directions.map((direction) => {
                    const delta = direction.label === 'Dive' ? .2 : direction.label === 'Rise' ? -.2 : 0;
                    const depth = Math.round((last.depth + delta) * 100) / 100;
                    return (
                        <button
                            key={direction.label}
                            disabled={depth < 0 || full}
                            onClick={() =>
                                change([...route, { x: last.x + direction.x, z: last.z + direction.z, depth }])}
                        >
                            {direction.label}
                        </button>
                    );
                })}
                <button disabled={!undo} onClick={undo}>Undo point</button>
                {route.length > 1 && <button onClick={() => change(route.slice(0, -1))}>Remove last point</button>}
                <button disabled={!clear} onClick={clear}>Clear path</button>
            </div>
        </fieldset>
    );
}

function PathMap({ fish, route }: Pick<LoopProps, 'fish' | 'route'>) {
    const [expanded, expand] = useState(false);
    const selected = useContext(LoopSelection)?.selected;
    const radius = Math.max(1, ...route.map((point) => Math.hypot(point.x - fish.x, point.z - fish.z)));
    const scale = 60 / radius;
    const points = route.map((p) => ({ x: (p.x - fish.x) * scale, y: (p.z - fish.z) * scale }));
    const marker = selected === undefined ? undefined : points[selected];
    return (
        <button
            className="path-map"
            aria-label={expanded ? 'Shrink path map' : 'Enlarge path map'}
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
        >
            <svg aria-label="Path from above" viewBox="-80 -80 160 160">
                <polyline
                    points={'0,0 ' + points.map((p) => p.x + ',' + p.y).join(' ') + ' 0,0'}
                    stroke="var(--mint)"
                    strokeWidth="4"
                    fill="none"
                />
                <circle r="7" fill="white" />
                {points.map((point, index) => (
                    <circle
                        key={index}
                        cx={point.x}
                        cy={point.y}
                        r="5"
                        fill={index === points.length - 1 ? 'orange' : 'white'}
                    />
                ))}
                {marker && selected !== undefined && (
                    <g transform={'translate(' + marker.x + ' ' + marker.y + ')'}>
                        <circle r="13" fill="orange" stroke="white" strokeWidth="2" />
                        <text y="5" fontSize="15" textAnchor="middle" fill="#102033">{selected + 1}</text>
                    </g>
                )}
                <path
                    d={expanded ? 'M49 -69v20h20M49 -49L72 -72' : 'M52 -72h20v20M72 -72L49 -49'}
                    fill="none"
                    stroke="white"
                    strokeWidth="4"
                />
            </svg>
        </button>
    );
}
