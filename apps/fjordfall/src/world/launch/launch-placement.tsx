import { useState } from 'react';

import { AreaPicker } from '../../controls/area-picker.tsx';
import type { GroundPoint } from '../fjord-world.ts';
import { LaunchPreview } from '../release/launch-preview.tsx';
import {
    adjustLaunch,
    launches,
    launchMapRadius,
    launchNear,
    type Launch,
    type LaunchSearch
} from '../release/launch.ts';
import { LaunchActions } from './launch-actions.tsx';
import { LaunchHeader, useLaunchReturn } from './launch-header.tsx';
import type { LaunchChoice, LaunchStudioProps } from './launch-studio.tsx';

interface PlacementProps extends LaunchChoice, Pick<LaunchStudioProps, 'back' | 'cancel' | 'studio'> {
    readonly findWater: () => void;
}
const center = { x: 0, z: 0 };

export function LaunchPlacement(props: PlacementProps) {
    const { initial, studio, back, cancel } = props;
    const [history, change] = useState<readonly Launch[]>('issue' in initial ? [] : [initial]);
    const [map, showMap] = useState(false);
    const [precise, showPosition] = useState(false);
    const [feedback, report] = useState('');
    const trial = history.at(-1);
    const { button: mapButton, remember } = useLaunchReturn(map, '.launch-content');
    const view = studio.snapshot();
    const header = { busy: view.busy, cancel, back: map ? () => showMap(false) : back };
    function place(next: Launch, point: GroundPoint) {
        const distance = Math.hypot(next.item.x - point.x, next.item.z - point.z);
        report(distance ? 'Moved ' + distance.toFixed(1) + ' m to the nearest clear spot.' : '');
        change([...history.slice(-31), next]);
        showMap(false);
    }
    if (!trial || map) {
        return (
            <>
                <LaunchHeader key="location" {...header} title={initial.kind + ' · Location'} />
                <div className="launch-content">
                    <LaunchMap copy={trial ?? initial} place={place} />
                </div>
            </>
        );
    }
    function undo() {
        report('');
        change(history.slice(0, -1));
    }
    return (
        <>
            <LaunchHeader
                {...header}
                title={trial.kind === 'Vehicle' ? trial.item.travelDesign?.gait?.kind ?? trial.kind : trial.kind}
            />
            <LaunchActions {...props} trial={trial}>
                <LaunchPreview trial={trial} studio={studio} />
                <LaunchAdjust
                    trial={trial}
                    place={place}
                    undo={history.length > 1 ? undo : undefined}
                    precise={precise}
                    togglePosition={() => showPosition(!precise)}
                    map={() => {
                        remember();
                        showMap(true);
                    }}
                    mapButton={mapButton}
                    feedback={feedback}
                    report={report}
                />
            </LaunchActions>
        </>
    );
}

interface LaunchMapProps {
    readonly copy: LaunchSearch | Launch;
    readonly place: (next: Launch, point: GroundPoint) => void;
}

function LaunchMap({ copy, place }: LaunchMapProps) {
    const { destination, item, kind } = copy;
    const [turns, setTurns] = useState(item.turns);
    const surface = copy.companion === 'Swim'
        ? 'water or land'
        : kind === 'Vehicle'
        ? 'road or land'
        : launches[kind].surface.toLowerCase();
    const prompt = kind === 'Bird' ? 'Choose where to fly above the landscape.' : 'Choose ' + surface + '.';

    function preview(point: GroundPoint) {
        const next = launchNear({ ...copy, item: { ...item, turns } }, point);
        if (typeof next === 'string') {
            return next;
        }
        place(next, point);
    }

    return (
        <AreaPicker
            world={destination}
            start={'issue' in copy ? center : item}
            issue={'issue' in copy ? copy.issue : ''}
            hint={prompt + ' We’ll look for room within ' + launchMapRadius + ' m.'}
            heading={{ degrees: turns * 90, turn: () => setTurns((turns + 1) % 4) }}
            preview={preview}
        />
    );
}

interface AdjustProps {
    readonly trial: Launch;
    readonly precise: boolean;
    readonly togglePosition: () => void;
    readonly place: (next: Launch, point: GroundPoint) => void;
    readonly undo: (() => void) | undefined;
    readonly map: () => void;
    readonly mapButton: React.RefObject<HTMLButtonElement | null>;
    readonly feedback: string;
    readonly report: (feedback: string) => void;
}

function LaunchAdjust({ trial, place, undo, map, mapButton, feedback, report, precise, togglePosition }: AdjustProps) {
    const { x, z, turns } = trial.item;
    const swimmer = trial.kind === 'Bird' ? trial.destination.objects.findLast((object) => object.swim) : undefined;
    function move(dx: number, dz: number, turn = false) {
        const point = { x: x + dx, z: z + dz, turns: turn ? (turns + 1) % 4 : turns };
        const next = adjustLaunch(trial, point);
        if (typeof next === 'string') {
            report(next);
            return;
        }
        place(next, point);
    }
    return (
        <>
            <div className="row launch-position">
                <strong>
                    Preview · {trial.world.name} · {trial.surface}
                    {precise && ` · ${Number(x.toFixed(2))}, ${Number(z.toFixed(2))} · ${turns * 90}°`}
                </strong>
                <button aria-expanded={precise} onClick={togglePosition}>Position</button>
                {trial.world.terrain && <button ref={mapButton} onClick={map}>Choose on map</button>}
            </div>
            {swimmer && (
                <button
                    title={swimmer.name}
                    onClick={() => {
                        const next = adjustLaunch(trial, { x: swimmer.x, z: swimmer.z, turns });
                        if (typeof next === 'string') {
                            report(next);
                        }
                        else {
                            place(next, swimmer);
                        }
                    }}
                >
                    Fly above swimmer
                </button>
            )}
            {feedback && <small role="status">{feedback}</small>}
            <div className="launch-adjust">
                <button aria-label="Move left" onClick={() => move(-1, 0)}>←</button>
                <button aria-label="Move forward" onClick={() => move(0, -1)}>↑</button>
                <button aria-label="Move back" onClick={() => move(0, 1)}>↓</button>
                <button aria-label="Move right" onClick={() => move(1, 0)}>→</button>
                <button onClick={() => move(0, 0, true)}>Turn creation</button>
                <button disabled={!undo} onClick={undo}>Undo placement</button>
            </div>
        </>
    );
}
