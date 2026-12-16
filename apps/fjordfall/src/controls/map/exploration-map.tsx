import { useEffect, useMemo, useRef, useState } from 'react';
import { mapArea, mapPosition, type MapSnapshot, type Navigation, type Waypoint } from '../../play/exploration-map.ts';
import { COVE_GROUND } from '../../world/cove.ts';
import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';
import type { PlayerInput } from '../input/player-input.ts';
import { PinControls, usePins } from '../settings/pin-controls.tsx';
import { MapSurface } from './map-surface.tsx';
import './exploration-map.css';

interface Props {
    readonly input: PlayerInput;
    readonly world: FjordWorld;
    readonly navigation: Navigation;
}
function coordinates(p: GroundPoint) {
    return Math.round(p.x) + ', ' + Math.round(p.z);
}
function MapPanel({ world, navigation, snapshot, close }: {
    world: FjordWorld;
    navigation: Navigation;
    snapshot: MapSnapshot;
    close: () => void;
}) {
    const { here } = snapshot;
    const state = usePins(world);
    const places = [...snapshot.places, ...state.pins];
    const [view, zoom] = useState<'Whole world' | 'Nearby' | 'Destination'>('Whole world');
    const [selected, choose] = useState<Waypoint | undefined>(() =>
        navigation.target?.object ? places.find((p) => p.object === navigation.target?.object) : navigation.target
    );
    const center = view === 'Destination' && selected ? selected : here;
    const area = useMemo(() => mapArea(world, center, view !== 'Whole world'), [world, center, view]);
    function offMap(point: GroundPoint) {
        const { u, v } = mapPosition(area, point);
        return u < 0 || v < 0 || u > 1 || v > 1;
    }
    const outside = selected && !world.terrain && Math.abs(selected.x) > COVE_GROUND[0].maxX;
    const index = selected
        ? places.findIndex((p) =>
            p === selected || (selected.pin && p.pin === selected.pin) ||
            (!selected.pin && !selected.object && p.name === selected.name && p.x === selected.x && p.z === selected.z)
        )
        : -1;
    return (
        <>
            <div className="row">
                <strong>{world.name}</strong>
                <button onClick={close}>Back</button>
            </div>
            <div className="map-layout">
                <MapSurface
                    world={world}
                    snapshot={{ here, places }}
                    area={area}
                    selected={selected}
                    mark={(point) => {
                        if (view === 'Nearby' && offMap(point)) {
                            zoom('Destination');
                        }
                        choose(point);
                    }}
                />
                <div className="map-options">
                    <div className="row">
                        <span>
                            <strong>You</strong> · {coordinates(here)}
                        </span>
                        <span>↑ North · {area.span} m</span>
                    </div>
                    <div className="row map-zoom">
                        {(['Whole world', 'Nearby', 'Destination'] as const).map((name) => (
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
                    <label>
                        Landmark<select value={index} onChange={(event) => choose(places[Number(event.target.value)])}>
                            <option value="-1" disabled>{selected?.name ?? 'Choose a place'}</option>
                            {places.map((p, i) => <option value={i} key={i}>{p.name}</option>)}
                        </select>
                    </label>
                    {outside
                        ? <small role="alert">Outside the cove. Choose a point closer to the bridge.</small>
                        : (
                            <small role="status">
                                {selected && offMap(selected)
                                    ? 'Destination off map. Choose Destination to see it.'
                                    : offMap(here)
                                    ? 'You are off map. Choose Nearby to find yourself.'
                                    : 'Tap the map or use the arrow keys to drop a pin.'}
                            </small>
                        )}
                    <strong>{selected ? selected.name + ' · ' + coordinates(selected) : 'Choose a destination'}</strong>
                    {!outside && (
                        <PinControls
                            key={selected?.name}
                            here={here}
                            selected={selected}
                            state={state}
                            choose={(place) => {
                                if (!place && selected?.pin && selected.pin === navigation.target?.pin) {
                                    navigation.target = undefined;
                                }
                                if (!place && view === 'Destination') {
                                    zoom('Nearby');
                                }
                                choose((current) => current === selected ? place : current);
                            }}
                        />
                    )}
                    <button
                        className="primary"
                        disabled={!selected || outside}
                        onClick={() => {
                            navigation.target = selected;
                            close();
                        }}
                    >
                        Guide me
                    </button>
                </div>
            </div>
        </>
    );
}

export function ExplorationMap({ input, world, navigation }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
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
    return (
        <>
            <button
                aria-keyshortcuts="M"
                ref={trigger}
                onClick={() => {
                    const data = navigation.snapshot(world);
                    if (!data) {
                        return;
                    }
                    input.clear();
                    input.previewing = true;
                    document.exitPointerLock?.();
                    show(data);
                    dialog.current?.showModal();
                }}
            >
                Map
            </button>
            <dialog
                className="exploration-map"
                aria-label="Exploration map"
                ref={dialog}
                onClose={() => {
                    input.previewing = false;
                    input.clear();
                    show(undefined);
                    trigger.current?.focus();
                }}
            >
                {snapshot && (
                    <MapPanel
                        world={world}
                        navigation={navigation}
                        snapshot={snapshot}
                        close={() => dialog.current?.close()}
                    />
                )}
            </dialog>
        </>
    );
}
