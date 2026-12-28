import {
    useEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import {
    mapArea,
    mapPosition,
    type MapArea,
    type MapSnapshot,
    type Navigation,
    type Waypoint
} from '../../play/exploration-map.ts';
import { COVE_GROUND } from '../../world/cove.ts';
import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';
import type { PlayerInput } from '../input/player-input.ts';
import { usePlayDialog } from '../session/use-play-dialog.ts';
import { PinControls, usePins } from '../settings/pin-controls.tsx';
import { MapSurface } from './map-surface.tsx';
import './exploration-map.css';

interface ExplorationMapProps {
    readonly input: PlayerInput;
    readonly world: FjordWorld;
    readonly navigation: Navigation;
    readonly swim: { readonly cue: string; readonly near: (target: GroundPoint) => string | undefined; } | undefined;
}

interface MapPanelProps extends ExplorationMapProps {
    readonly snapshot: MapSnapshot;
    readonly close: () => void;
}

const views = ['Whole world', 'Nearby', 'Destination'] as const;
type MapView = typeof views[number];

interface MapOptionsProps {
    readonly snapshot: MapSnapshot;
    readonly selected: Waypoint | undefined;
    readonly choose: (point: Waypoint) => void;
    readonly view: MapView;
    readonly zoom: (view: MapView) => void;
}

interface MapSelection extends MapOptionsProps {
    readonly area: MapArea;
    readonly outside: boolean;
    readonly mark: (point: Waypoint) => void;
    readonly updatePin: (place?: Waypoint) => void;
    readonly state: ReturnType<typeof usePins>;
}

export function ExplorationMap(props: ExplorationMapProps) {
    const cue = props.swim?.cue;
    const trigger = useRef<HTMLButtonElement>(null);
    const [snapshot, show] = useState<MapSnapshot>();
    useEffect(() => {
        function shortcut(event: KeyboardEvent) {
            if (
                event.code !== 'KeyM' || event.repeat || event.ctrlKey || event.metaKey || event.altKey ||
                document.querySelector('dialog[open]')
            ) {
                return;
            }
            if (event.target instanceof HTMLElement && event.target.matches('select,input,textarea')) {
                return;
            }
            trigger.current?.click();
        }
        window.addEventListener('keydown', shortcut);
        return () => window.removeEventListener('keydown', shortcut);
    }, []);

    function close() {
        show(undefined);
    }

    return (
        <>
            <button
                className="open-map"
                aria-description={cue}
                aria-keyshortcuts="M"
                ref={trigger}
                onClick={(event) => {
                    event.currentTarget.focus();
                    show(props.navigation.snapshot(props.world));
                }}
            >
                Map
                {cue && <small aria-hidden="true">{cue}</small>}
            </button>
            {snapshot && <MapPanel {...props} snapshot={snapshot} close={close} />}
        </>
    );
}

function MapPanel({ input, world, navigation, snapshot, close, swim }: MapPanelProps) {
    const dialog = usePlayDialog(input);
    const selection = useMapSelection(world, navigation, snapshot);
    const [failure, report] = useState<{ point: Waypoint; message: string; }>();
    const { area, selected, outside, mark, updatePin, state } = selection;
    const { here } = snapshot;

    function guide() {
        navigation.target = selected;
        close();
    }

    return (
        <dialog className="exploration-map" aria-label="Exploration map" ref={dialog} onCancel={close}>
            <div className="row">
                <div className="map-title">
                    <strong>{world.name}</strong>
                    <span>
                        <b>You</b> · {coordinates(here)} · ↑ North · {area.span} m
                    </span>
                </div>
                <button onClick={close}>Back</button>
            </div>
            <div className="map-layout">
                <MapSurface world={world} snapshot={selection.snapshot} area={area} selected={selected} mark={mark} />
                {failure && failure.point === selected ? <small role="alert">{failure.message}</small> : outside
                    ? <small role="alert">Outside the cove. Choose a point closer to the bridge.</small>
                    : <small role="status">{pinInstruction(area, here, selected)}</small>}
                <div className="map-options">
                    <MapOptions {...selection} />
                    {!outside && (
                        <PinControls
                            key={selected?.name}
                            here={here}
                            selected={selected}
                            state={state}
                            choose={updatePin}
                        />
                    )}
                </div>
                <MapTravel
                    selected={outside ? undefined : selected}
                    swim={swim}
                    report={report}
                    guide={guide}
                />
            </div>
        </dialog>
    );
}

interface MapTravelProps {
    readonly selected: Waypoint | undefined;
    readonly swim: ExplorationMapProps['swim'];
    readonly report: (failure: { point: Waypoint; message: string; }) => void;
    readonly guide: () => void;
}

function MapTravel({ selected, swim, report, guide }: MapTravelProps) {
    return (
        <div className="map-travel">
            <button className="primary" disabled={!selected} onClick={guide}>Guide me</button>
            {swim && selected && !selected.object && (
                <button
                    className="primary"
                    onClick={() => {
                        const message = swim.near(selected);
                        if (message) {
                            report({ point: selected, message });
                            return;
                        }
                        guide();
                    }}
                >
                    Swim nearby
                </button>
            )}
        </div>
    );
}

function useMapSelection(world: FjordWorld, navigation: Navigation, snapshot: MapSnapshot): MapSelection {
    const state = usePins(world);
    const { here } = snapshot;
    const places = [...snapshot.places, ...state.pins];
    const [view, zoom] = useState<MapView>(() => {
        // A cluster near the player can collapse into a single tap target at island scale.
        const nearby = mapArea(world, here, true);
        const local = places.filter((point) => !offMap(nearby, point));
        return local.length >= 8 ? 'Nearby' : 'Whole world';
    });
    const [selected, choose] = useState<Waypoint | undefined>(() =>
        navigation.target?.object
            ? places.find((place) => place.object === navigation.target?.object)
            : navigation.target
    );
    const center = view === 'Destination' && selected ? selected : here;
    const area = useMemo(() => mapArea(world, center, view !== 'Whole world'), [world, center, view]);
    const outside = !!selected && !world.terrain && Math.abs(selected.x) > COVE_GROUND[0].maxX;

    function mark(point: Waypoint) {
        if (view === 'Nearby' && offMap(area, point)) {
            zoom('Destination');
        }
        choose(point);
    }

    function updatePin(place?: Waypoint) {
        if (!place && selected?.pin && selected.pin === navigation.target?.pin) {
            navigation.target = undefined;
        }
        if (!place && view === 'Destination') {
            zoom('Nearby');
        }
        choose((current) => current === selected ? place : current);
    }

    return { snapshot: { here, places }, view, zoom, area, selected, choose, outside, mark, updatePin, state };
}

function MapOptions({ snapshot, selected, choose, view, zoom }: MapOptionsProps) {
    const { places } = snapshot;
    const index = selected
        ? places.findIndex((place) =>
            place === selected || (selected.pin && place.pin === selected.pin) ||
            (!selected.pin && !selected.object && place.name === selected.name && place.x === selected.x &&
                place.z === selected.z)
        )
        : -1;
    return (
        <>
            <label>
                Landmark<select value={index} onChange={(event) => choose(places[Number(event.target.value)])}>
                    <option value="-1" disabled>{selected?.name ?? 'Choose a place'}</option>
                    {places.map((place, i) => <option value={i} key={i}>{place.name}</option>)}
                </select>
            </label>
            <strong>{selected ? selected.name + ' · ' + coordinates(selected) : 'Choose a destination'}</strong>
            <div className="map-zoom">
                {views.map((name) => (
                    <button
                        key={name}
                        disabled={name === 'Destination' && !selected}
                        aria-pressed={view === name}
                        onClick={() => zoom(name)}
                    >
                        {name}
                    </button>
                ))}
            </div>
        </>
    );
}

function coordinates(point: GroundPoint) {
    return Math.round(point.x) + ', ' + Math.round(point.z);
}

function offMap(area: MapArea, point: GroundPoint) {
    const { u, v } = mapPosition(area, point);
    return u < 0 || v < 0 || u > 1 || v > 1;
}

function pinInstruction(area: MapArea, here: GroundPoint, selected: Waypoint | undefined) {
    if (selected && offMap(area, selected)) {
        return 'Destination off map. Choose Destination to see it.';
    }
    if (offMap(area, here)) {
        return 'You are off map. Choose Nearby to find yourself.';
    }
    return 'Tap or use arrow keys to drop a pin.';
}
