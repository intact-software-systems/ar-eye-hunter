import { useId, useState, useSyncExternalStore } from 'react';

import { AreaPicker } from '../controls/area-picker.tsx';
import type { CompanionMovement } from '../play/travelling-companion.ts';
import { Thumbnail } from '../rules/rule-editor.tsx';
import { starterTerrain } from '../terrain/starter-terrain.ts';
import { WorldChoices } from '../terrain/world-choices.tsx';
import { MovementPicker } from './companion-movement.tsx';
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
    readonly travel?: { readonly model: WorldObject; readonly kind: 'Bird' | 'Vehicle' | 'Companion'; };
    readonly source: WorldObject;
    readonly studio: Studio;
    readonly back: () => void;
    readonly cancel: () => void;
}

interface LaunchChoice {
    readonly companion: CompanionMovement | undefined;
    readonly model: WorldObject;
    readonly source: WorldObject;
    readonly destination: Destination;
    readonly initial: LaunchSearch | Launch;
}

function suggestedMovement(source: WorldObject): CompanionMovement {
    if (source.swim) {
        return 'Swim';
    }
    return source.abilities?.enabled.includes('Fly') || source.travelDesign?.wings ? 'Fly' : 'Ground';
}

function launchHint(kind: LaunchKind | undefined, model: WorldObject, companion: CompanionMovement | undefined) {
    if (companion === 'Swim') {
        return 'Choose a home near open water. Try Archipelago. Your companion waits until you reach water.';
    }
    if (companion) {
        return 'Choose how your companion follows you. The original keeps its rules.';
    }
    if (kind === 'Vehicle' && model.travelDesign?.gait) {
        return model.travelDesign.gait.kind;
    }
    return kind ?? 'Choose how to enter the world with a copy.';
}

interface PlacementInput {
    readonly studio: Studio;
    readonly kind: LaunchKind | undefined;
    readonly source: WorldObject;
    readonly model: WorldObject;
    readonly companion: CompanionMovement | undefined;
}

function useLaunchPlacement({ studio, kind, source, model, companion }: PlacementInput) {
    const [choice, setChoice] = useState<LaunchChoice>();
    const [error, report] = useState('');
    const view = studio.snapshot();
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
        const initial = prepareLaunch({ source: model, kind, destination: world, nextId: () => studio.nextId() });
        if (typeof initial === 'string') {
            report(initial);
            return;
        }
        report('');
        setChoice({ source, model, destination, initial, companion });
    }
    return { choice, cancelPlacement: () => setChoice(undefined), error, select, clearError: () => report('') };
}

export function LaunchStudio({ studio, source, back, cancel, travel }: LaunchStudioProps) {
    const [movement, setMovement] = useState(() => suggestedMovement(source));
    const companion = travel?.kind === 'Companion' ? movement : undefined;
    const [name, rename] = useState('');
    const model = travel?.kind === 'Companion'
        ? { ...travel.model, name: name.trim() || source.name }
        : travel?.model ?? source;
    const [kind, choose] = useState<LaunchKind | undefined>(travel?.kind);
    const view = studio.snapshot();
    const worlds = [view.world, ...view.worlds.filter((o) => o.id !== view.world.id)].filter((o) => !o.game);
    const { choice, cancelPlacement, error, select, clearError } = useLaunchPlacement({
        studio,
        kind,
        source,
        model,
        companion
    });
    function previous() {
        clearError();
        if (!kind || travel) {
            return back();
        }
        choose(undefined);
    }
    if (choice) {
        return <LaunchPlacement {...choice} studio={studio} back={cancelPlacement} cancel={cancel} />;
    }
    return (
        <>
            <LaunchHeader
                busy={view.busy}
                back={previous}
                title={companion ? 'Choose home' : kind ? 'Choose world' : 'Launch as…'}
                cancel={cancel}
            />
            <div className="launch-source">
                <Thumbnail item={model} />
                {companion
                    ? (
                        <label>
                            Companion name<input
                                maxLength={48}
                                placeholder={source.name}
                                value={name}
                                onChange={(event) => rename(event.target.value)}
                            />
                        </label>
                    )
                    : <strong>{source.name}</strong>}
                <small>{launchHint(kind, model, companion)}</small>
            </div>
            {companion && <MovementPicker movement={movement} choose={setMovement} disabled={view.busy} />}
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

export function LaunchHeader({ busy, title, back, cancel }: HeaderProps) {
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

interface PlacementProps extends LaunchChoice, Pick<LaunchStudioProps, 'back' | 'cancel' | 'studio'> {}
const center = { x: 0, z: 0 };

function LaunchPlacement({ companion, model, source, initial, destination, studio, back, cancel }: PlacementProps) {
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
            <LaunchHeader
                {...header}
                title={trial.kind === 'Vehicle' ? trial.item.travelDesign?.gait?.kind ?? trial.kind : trial.kind}
            />
            <LaunchPreview trial={trial} studio={studio} />
            <LaunchAdjust
                trial={trial}
                place={place}
                undo={history.length > 1 ? undo : undefined}
                map={() => showMap(true)}
                feedback={feedback}
                report={report}
            />
            <LaunchActions
                companion={companion}
                model={model}
                source={source}
                trial={trial}
                studio={studio}
                destination={destination}
            />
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
    readonly companion: CompanionMovement | undefined;
    readonly model: WorldObject;
    readonly source: WorldObject;
    readonly trial: Launch;
    readonly studio: Studio;
    readonly destination: Destination;
}

function LaunchActions({ companion, model, source, trial, studio, destination }: ActionProps) {
    const view = studio.snapshot();
    const choice = useSyncExternalStore(studio.companion.subscribe, studio.companion.snapshot);
    const warning = useId();
    const replacing = companion && !!choice.bond;
    const locked = view.busy || view.status !== 'Saved' || view.draftSaving;
    const gait = trial.kind === 'Vehicle' ? trial.item.travelDesign?.gait : undefined;
    const launch = gait
        ? {
            action: gait.kind === 'Crawl' ? 'Start crawling' : 'Start walking',
            hint: 'Hold Forward or W and steer with the stick or A/D.'
        }
        : launches[trial.kind];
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
            {companion
                ? (
                    <small id={warning}>
                        {replacing
                            ? 'Meet companion replaces your current companion and clears its personality, favourites, tricks and house. The old drawing stays at home.'
                            : 'This spot is home. Meet your companion to travel together.'} Your original stays in{' '}
                        {view.world.name}.
                    </small>
                )
                : <small>{launch.hint} Your original stays in {view.world.name}.</small>}
            {trial.item.disabledRules?.length
                ? <small role="status">Reconnect missing rule targets in Build.</small>
                : null}
            {view.notice && <small role="status">{view.notice}</small>}
            <div className="release-actions">
                <button
                    aria-describedby={replacing ? warning : undefined}
                    disabled={locked || (!!companion && choice.busy)}
                    className="primary"
                    onClick={() => release(true)}
                >
                    {launch.action}
                </button>
                {!companion && <button disabled={locked} onClick={() => release(false)}>Place and build</button>}
            </div>
        </>
    );
}
