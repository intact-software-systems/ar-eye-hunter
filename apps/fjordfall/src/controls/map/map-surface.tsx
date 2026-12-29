import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import {
    mapArea,
    mapPosition,
    mapSurface,
    pointOnMap,
    type MapArea,
    type MapSnapshot,
    type Waypoint
} from '../../play/exploration-map.ts';
import type { TerrainMaterial } from '../../terrain/landscapes.ts';
import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';

const palette: Record<TerrainMaterial, string> = {
    Grass: '#80b36e',
    Water: '#206982',
    Wood: '#b77649',
    Sand: '#efd094',
    Snow: '#f2fcff',
    Leaves: '#27724e',
    Road: '#a5a08b',
    Air: '#182433',
    Rock: '#778290'
};
interface LandmarkChoiceProps {
    readonly places: readonly Waypoint[];
    readonly selected: Waypoint | undefined;
    readonly choose: (point: Waypoint) => void;
}

export function LandmarkChoice({ places, selected, choose }: LandmarkChoiceProps) {
    const index = selected
        ? places.findIndex((place) =>
            place === selected || (selected.pin && place.pin === selected.pin) ||
            (!selected.pin && !selected.object && place.name === selected.name && place.x === selected.x &&
                place.z === selected.z)
        )
        : -1;
    return (
        <label>
            Landmark<select value={index} onChange={(event) => choose(places[Number(event.target.value)])}>
                {index < 0 && <option value="-1" disabled>{selected?.name ?? 'Choose a place'}</option>}
                {places.map((place, i) => <option value={i} key={i}>{place.name}</option>)}
            </select>
        </label>
    );
}

interface MapSurfaceProps {
    readonly world: FjordWorld;
    readonly area: MapArea;
    readonly snapshot: MapSnapshot;
    readonly selected?: Waypoint;
    readonly snapToPlaces: boolean;
    readonly mark: (point: Waypoint) => void;
}
function move(event: KeyboardEvent<HTMLCanvasElement>, props: MapSurfaceProps) {
    const { world, selected, snapshot, mark } = props;
    // The pin can be outside the zoomed view. Only the world edges constrain a nudge.
    const area = mapArea(world, snapshot.here, false);
    const { u, v } = mapPosition(area, selected ?? snapshot.here);
    const step = (event.shiftKey ? 10 : 1) / area.span;
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    if (!dx && !dy) {
        return;
    }
    event.preventDefault();
    mark({ ...pointOnMap(area, { u: u + step * dx, v: v + step * dy }), name: 'Map pin' });
}
function pinAt(event: MouseEvent<HTMLCanvasElement>, { area, snapshot, snapToPlaces }: MapSurfaceProps) {
    const box = event.currentTarget.getBoundingClientRect();
    const point = pointOnMap(area, {
        u: (event.clientX - box.left) / box.width,
        v: (event.clientY - box.top) / box.height
    });
    let target: Waypoint = { ...point, name: 'Map pin' };
    // Picking water beside a landmark must not move a placement pin onto land.
    if (!snapToPlaces) {
        return target;
    }
    let radius = area.span * 14 / box.width;
    for (const place of snapshot.places) {
        const distance = Math.hypot(point.x - place.x, point.z - place.z);
        if (distance <= radius) {
            target = place;
            radius = distance;
        }
    }
    return target;
}

export function MapSurface(props: MapSurfaceProps) {
    const { area, world, snapshot, selected, mark } = props;
    const canvas = useRef<HTMLCanvasElement>(null);
    const size = Math.min(160, area.span);
    useLayoutEffect(() => {
        const ctx = canvas.current?.getContext('2d');
        if (!ctx) {
            return;
        }
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const point = pointOnMap(area, { u: (x + .5) / size, v: (y + .5) / size });
                ctx.fillStyle = palette[mapSurface(world, point)];
                ctx.fillRect(x, y, 1, 1);
            }
        }
    }, [area, world, size]);
    const position = (point: GroundPoint) => {
        const { u, v } = mapPosition(area, point);
        return { left: u * 100 + '%', top: v * 100 + '%' };
    };
    const { here, places } = snapshot;
    return (
        <div className="map-surface">
            <canvas
                ref={canvas}
                width={size}
                height={size}
                aria-label="World map"
                tabIndex={0}
                onKeyDown={(e) => move(e, props)}
                onClick={(event) => mark(pinAt(event, props))}
            />
            {places.map((place, i) => (
                <i className={place.pin ? 'saved-pin' : undefined} aria-hidden="true" key={i} style={position(place)} />
            ))}
            {selected && <b aria-hidden="true" style={position(selected)} />}
            <span
                aria-hidden="true"
                style={{ ...position(here), transform: 'translate(-50%,-50%) rotate(' + (-here.yaw) + 'rad)' }}
            >
                ▲
            </span>
        </div>
    );
}
