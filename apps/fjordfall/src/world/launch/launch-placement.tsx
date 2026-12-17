import {
    useId,
    useState,
    useSyncExternalStore
} from 'react';

import { AreaPicker } from '../../controls/area-picker.tsx';
import type { CompanionMovement } from '../../play/travelling-companion.ts';
import { type GroundPoint, type WorldObject } from '../fjord-world.ts';
import { releaseCreation, type Destination } from '../release-creation.ts';
import { LaunchPreview } from '../release/launch-preview.tsx';
import {
    adjustLaunch,
    launches,
    launchMapRadius,
    launchNear,
    type Launch,
    type LaunchSearch
} from '../release/launch.ts';
import type { Studio } from '../studio.ts';
import { LaunchHeader, useLaunchReturn } from './launch-header.tsx';
import type { LaunchChoice, LaunchStudioProps } from './launch-studio.tsx';

interface PlacementProps extends LaunchChoice, Pick<LaunchStudioProps, 'back' | 'cancel' | 'studio'> {}
const center = { x: 0, z: 0 };

export function LaunchPlacement(
    { companion, model, source, initial, destination, studio, back, cancel }: PlacementProps
) {
    const [history, change] = useState<readonly Launch[]>('issue' in initial ? [] : [initial]);
    const [map, showMap] = useState(false);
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
            <LaunchActions {...{ companion, model, source, trial, studio, destination }}>
                <LaunchPreview trial={trial} studio={studio} />
                <LaunchAdjust
                    trial={trial}
                    place={place}
                    undo={history.length > 1 ? undo : undefined}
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
    const surface = kind === 'Vehicle' ? 'road or land' : launches[kind].surface.toLowerCase();
    const prompt = kind === 'Bird' ? 'Choose where to fly above the landscape.' : 'Choose ' + surface + '.';

    function preview(point: GroundPoint) {
        const next = launchNear({ destination, kind, item: { ...item, turns } }, point);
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
    readonly place: (next: Launch, point: GroundPoint) => void;
    readonly undo: (() => void) | undefined;
    readonly map: () => void;
    readonly mapButton: React.RefObject<HTMLButtonElement | null>;
    readonly feedback: string;
    readonly report: (feedback: string) => void;
}

function LaunchAdjust({ trial, place, undo, map, mapButton, feedback, report }: AdjustProps) {
    const { x, z, turns } = trial.item;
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
            <div className="row">
                <strong>Preview · {trial.world.name} · {trial.surface} · {x}, {z} · {turns * 90}°</strong>
                {trial.world.terrain && <button ref={mapButton} onClick={map}>Choose on map</button>}
            </div>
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

interface ActionProps {
    readonly children: React.ReactNode;
    readonly companion: CompanionMovement | undefined;
    readonly model: WorldObject;
    readonly source: WorldObject;
    readonly trial: Launch;
    readonly studio: Studio;
    readonly destination: Destination;
}

function LaunchActions({ children, companion, model, source, trial, studio, destination }: ActionProps) {
    const view = studio.snapshot();
    const choice = useSyncExternalStore(studio.companion.subscribe, studio.companion.snapshot);
    const warning = useId();
    const replacing = companion && !!choice.bond;
    const locked = view.busy || view.status !== 'Saved' || view.draftSaving;
    const launch = launchInstructions(trial);
    function release(play: boolean) {
        if (locked || studio.snapshot().busy) {
            return;
        }
        void releaseCreation(studio, {
            companion,
            source,
            model,
            destination,
            world: trial.world,
            item: trial.item,
            play
        });
    }
    return (
        <>
            <div className="launch-content">
                {children}
                <small>
                    {companion ? 'This spot is home. Meet your companion to travel together.' : launch.hint}{' '}
                    Your original stays in {view.world.name}.{' '}
                    {!companion && 'Place in world opens the copy in Build without playing.'}
                </small>
                {trial.item.disabledRules?.length
                    ? <small role="status">Reconnect missing rule targets in Build.</small>
                    : null}
                {view.notice && <small role="status">{view.notice}</small>}
            </div>
            <div className="release-actions">
                {replacing && (
                    <small id={warning}>
                        This replaces your current companion and clears its personality, favourites, tricks and house.
                        The old drawing stays at home.
                    </small>
                )}
                <button
                    aria-describedby={replacing ? warning : undefined}
                    disabled={locked || (!!companion && choice.busy)}
                    className="primary"
                    onClick={() => release(true)}
                >
                    {launch.action}
                </button>
                {!companion && <button disabled={locked} onClick={() => release(false)}>Place in world</button>}
            </div>
        </>
    );
}

function launchInstructions(trial: Launch) {
    const gait = trial.kind === 'Vehicle' ? trial.item.travelDesign?.gait : undefined;
    return gait
        ? {
            action: gait.kind === 'Crawl' ? 'Start crawling' : 'Start walking',
            hint: 'Hold Forward or W and steer with the stick or A/D.'
        }
        : launches[trial.kind];
}
