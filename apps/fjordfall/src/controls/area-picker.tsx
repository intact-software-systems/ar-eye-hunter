import { useMemo, useState } from 'react';

import {
    mapArea,
    mapPosition,
    mapSurface,
    placementLandmarks,
    type Waypoint
} from '../play/exploration-map.ts';
import type { FjordWorld, GroundPoint } from '../world/fjord-world.ts';
import { LandmarkChoice, MapSurface } from './map/map-surface.tsx';
import './map/exploration-map.css';

interface AreaPickerProps {
    readonly world: FjordWorld;
    readonly start: GroundPoint;
    readonly hint: string;
    readonly issue: string;
    readonly preview: (point: GroundPoint) => string | undefined;
    readonly heading?: { readonly degrees: number; readonly turn: () => void; };
}

export function AreaPicker({ world, start, hint, issue, preview, heading }: AreaPickerProps) {
    const [selected, mark] = useState<Waypoint>({ x: start.x, z: start.z, name: 'Map pin' });
    const places = useMemo(() => placementLandmarks(world), [world]);
    const [zoom, setZoom] = useState<GroundPoint>();
    const [error, report] = useState(issue);
    const whole = useMemo(() => mapArea(world, start, false), [world, start]);
    const area = useMemo(() => zoom ? mapArea(world, zoom, true) : whole, [world, zoom, whole]);
    const { x, z } = selected;
    function select(point: Waypoint) {
        const next = {
            x: Math.min(whole.x + whole.span - .5, Math.round(point.x * 2) / 2),
            z: Math.min(whole.z + whole.span - .5, Math.round(point.z * 2) / 2),
            name: point.name
        };
        const { u, v } = mapPosition(area, next);
        if (zoom && (u < 0 || u >= 1 || v < 0 || v >= 1)) {
            setZoom(undefined);
        }
        report('');
        mark(next);
    }
    return (
        <section className="area-picker">
            <MapSurface
                world={world}
                area={area}
                snapshot={{ here: { x: start.x, z: start.z, yaw: 0 }, places }}
                snapToPlaces={false}
                selected={selected}
                mark={select}
            />
            <div className="map-options">
                <strong>{world.name}</strong>
                {!!places.length && <LandmarkChoice places={places} selected={selected} choose={select} />}
                {(!error || error === issue) && <span>{hint}</span>}
                <small>Tap the map or use arrows (1 m, Shift for 10 m).</small>
                <output>{mapSurface(world, selected)} · {x}, {z}{heading && ' · ' + heading.degrees + '°'}</output>
                {error && <small className="warning" role="alert">{error}</small>}
                <div className="area-actions">
                    <button onClick={() => setZoom(zoom ? undefined : selected)}>
                        {zoom ? 'Whole world' : 'Zoom in'}
                    </button>
                    {heading && (
                        <button
                            onClick={() => {
                                report('');
                                heading.turn();
                            }}
                        >
                            Turn creation
                        </button>
                    )}
                    <button className="primary" onClick={() => report(preview(selected) ?? '')}>Preview here</button>
                </div>
            </div>
        </section>
    );
}
