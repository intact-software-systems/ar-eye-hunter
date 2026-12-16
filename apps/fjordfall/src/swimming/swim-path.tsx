import type { SwimPoint } from '../play/swimming/swim.ts';
import type { WorldObject } from '../world/fjord-world.ts';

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
    const radius = Math.max(1, ...route.map((point) => Math.hypot(point.x - fish.x, point.z - fish.z)));
    const scale = 6 / radius;
    const points = [fish, ...route, fish].map((p) => (p.x - fish.x) * scale + ',' + (p.z - fish.z) * scale).join(' ');
    return (
        <fieldset>
            <legend>Swim loop · {route.length}/32 points</legend>
            <div className="row">
                <svg aria-label="Path from above" viewBox="-8 -8 16 16" width="90" height="90">
                    <polyline points={points} stroke="var(--mint)" strokeWidth=".5" fill="none" />
                    <circle r=".75" fill="white" />
                    <circle cx={(last.x - fish.x) * scale} cy={(last.z - fish.z) * scale} r=".6" fill="orange" />
                </svg>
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
