import { useState } from 'react';

import { AreaPicker } from '../controls/area-picker.tsx';
import { Thumbnail } from '../rules/rule-editor.tsx';
import { starterTerrain } from '../terrain/starter-terrain.ts';
import { WorldChoices } from '../terrain/world-choices.tsx';
import {
    createWorld,
    projectName,
    type GroundPoint,
    type WorldObject
} from './fjord-world.ts';
import { LaunchPreview } from './launch-preview.tsx';
import {
    adjustLaunch,
    launches,
    launchMapRadius,
    launchNear,
    launchTypes,
    prepareLaunch,
    type Launch,
    type LaunchKind,
    type LaunchSearch
} from './launch.ts';
import { releaseCreation, type Destination } from './release-creation.ts';
import type { Studio } from './studio.ts';
import './launch-studio.css';

interface LaunchStudioProps {
    readonly source: WorldObject;
    readonly studio: Studio;
    readonly back: () => void;
    readonly cancel: () => void;
}

interface LaunchChoice {
    readonly source: WorldObject;
    readonly destination: Destination;
    readonly initial: LaunchSearch | Launch;
}

export function LaunchStudio({ studio, source, back, cancel }: LaunchStudioProps) {
    const [kind, choose] = useState<LaunchKind>();
    const [choice, setChoice] = useState<LaunchChoice>();
    const [error, report] = useState('');
    const view = studio.snapshot();
    const worlds = [view.world, ...view.worlds.filter((o) => o.id !== view.world.id)].filter((o) => !o.game);
    function select(destination: Destination) {
        if (!kind) {
            return;
        }
        const world = typeof destination === 'string'
            ? {
                ...createWorld(studio.nextId()),
                name: projectName(destination, view.worlds),
                terrain: starterTerrain(destination)
            }
            : destination;
        const initial = prepareLaunch({ source, kind, destination: world, nextId: () => studio.nextId() });
        if (typeof initial === 'string') {
            report(initial);
            return;
        }
        report('');
        setChoice({ source, destination, initial });
    }
    function previous() {
        report('');
        if (!kind) {
            return back();
        }
        choose(undefined);
    }
    if (choice) {
        return <LaunchPlacement {...choice} studio={studio} back={() => setChoice(undefined)} cancel={cancel} />;
    }
    return (
        <>
            <LaunchHeader
                busy={view.busy}
                back={previous}
                title={kind ? 'Choose world' : 'Launch as…'}
                cancel={cancel}
            />
            <div className="launch-source">
                <Thumbnail item={source} />
                <strong>{source.name}</strong>
                <small>{kind ?? 'Choose how to enter the world with a copy.'}</small>
            </div>
            {error && <small role="alert" className="warning">{error}</small>}
            {kind
                ? <WorldChoices worlds={worlds} locked={view.busy} open={select} create={select} />
                : <LaunchTypes choose={choose} />}
        </>
    );
}

interface HeaderProps {
    readonly busy: boolean;
    readonly title: string;
    readonly back: () => void;
    readonly cancel: () => void;
}

function LaunchHeader({ busy, title, back, cancel }: HeaderProps) {
    return (
        <div className="row">
            <button disabled={busy} onClick={back}>Back</button>
            <strong>{title}</strong>
            <button disabled={busy} onClick={cancel}>Cancel</button>
        </div>
    );
}

function LaunchTypes({ choose }: { choose: (kind: LaunchKind) => void; }) {
    return (
        <div className="launch-types">
            {launchTypes.map((name) => (
                <button key={name} aria-label={name} onClick={() => choose(name)}>
                    <strong>{name}</strong>
                    <small>{launches[name].hint}</small>
                </button>
            ))}
        </div>
    );
}

interface PlacementProps extends LaunchChoice, Omit<LaunchStudioProps, 'source'> {}
const center = { x: 0, z: 0 };

function LaunchPlacement({ source, initial, destination, studio, back, cancel }: PlacementProps) {
    const [history, change] = useState<readonly Launch[]>('issue' in initial ? [] : [initial]);
    const [map, showMap] = useState(false);
    const [feedback, report] = useState('');
    const trial = history.at(-1);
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
                <LaunchHeader {...header} title={initial.kind + ' · Location'} />
                <LaunchMap copy={trial ?? initial} place={place} />
            </>
        );
    }
    function undo() {
        report('');
        change(history.slice(0, -1));
    }
    return (
        <>
            <LaunchHeader {...header} title={trial.kind} />
            <LaunchPreview trial={trial} studio={studio} />
            <LaunchAdjust
                trial={trial}
                place={place}
                undo={history.length > 1 ? undo : undefined}
                map={() => showMap(true)}
                feedback={feedback}
                report={report}
            />
            <LaunchActions source={source} trial={trial} studio={studio} destination={destination} />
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
    readonly feedback: string;
    readonly report: (feedback: string) => void;
}

function LaunchAdjust({ trial, place, undo, map, feedback, report }: AdjustProps) {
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
                <strong>{trial.world.name} · {trial.surface} · {x}, {z} · {turns * 90}°</strong>
                {trial.world.terrain && <button onClick={map}>Choose on map</button>}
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
    readonly source: WorldObject;
    readonly trial: Launch;
    readonly studio: Studio;
    readonly destination: Destination;
}

function LaunchActions({ source, trial, studio, destination }: ActionProps) {
    const view = studio.snapshot();
    const locked = view.busy || view.status !== 'Saved' || view.draftSaving;
    function release(play: boolean) {
        if (locked || studio.snapshot().busy) {
            return;
        }
        void releaseCreation(studio, {
            source,
            model: source,
            destination,
            world: trial.world,
            item: trial.item,
            play
        });
    }
    return (
        <>
            <small>{launches[trial.kind].hint} Your original stays in {view.world.name}.</small>
            {trial.item.disabledRules?.length
                ? <small role="status">Reconnect missing rule targets in Build.</small>
                : null}
            {view.notice && <small role="status">{view.notice}</small>}
            <div className="release-actions">
                <button disabled={locked} className="primary" onClick={() => release(true)}>
                    {launches[trial.kind].action}
                </button>
                <button disabled={locked} onClick={() => release(false)}>Place and build</button>
            </div>
        </>
    );
}
