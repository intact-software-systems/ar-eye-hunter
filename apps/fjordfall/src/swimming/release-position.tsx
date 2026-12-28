import { useState } from 'react';

import { AreaPicker } from '../controls/area-picker.tsx';
import { distanceLabel } from '../play/exploration-map.ts';
import type { SwimPoint } from '../play/swimming/swim.ts';
import { lagoonSearchRadius } from '../terrain/lagoon-sites.ts';
import { swimmingWater } from '../terrain/swimming-water.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from '../world/fjord-world.ts';
import { PositionReadout } from '../world/launch/position-readout.tsx';
import { resolveSwimFit, type SwimFit } from './prepare-island.ts';
import { ReleaseMap } from './release-map.tsx';

interface Heading extends GroundPoint {
    readonly turns: number;
}

export interface ReleasePosition extends Heading {
    readonly fit: SwimFit;
    readonly site: number;
    // A restored search starts near the saved fish without a player-selected pin.
    readonly pin?: GroundPoint;
}

export function moveLoop(route: readonly SwimPoint[], from: Heading, to: Heading) {
    const turn = (to.turns - from.turns + 4) % 4;
    return route.map((point) => {
        let x = point.x - from.x;
        let z = point.z - from.z;
        for (let i = 0; i < turn; i++) {
            [x, z] = [z, -x];
        }
        return { x: to.x + x, z: to.z + z, depth: point.depth };
    });
}

interface PositionProps {
    readonly world: FjordWorld;
    readonly history: readonly ReleasePosition[];
    readonly chooseArea?: () => void;
    readonly change: (history: readonly ReleasePosition[]) => void;
}

function spotLabel(current: ReleasePosition) {
    const { pin } = current;
    if (pin && (pin.x !== current.x || pin.z !== current.z)) {
        return distanceLabel(current, pin) + ' from pin';
    }
    return current.site < 0 ? 'Custom spot' : 'Spot ' + (current.site + 1) + ' of ' + current.fit.sites.length;
}

export function ReleaseControls({ world, history, chooseArea, change }: PositionProps) {
    const [map, setMap] = useState(false);
    const [precise, showPosition] = useState(false);
    const current = history.at(-1)!;
    const { sites } = current.fit;
    const open = world.terrain && swimmingWater(world.terrain, current, { radius: 4, height: 1 });
    const next = (current.site + 1) % sites.length;
    function place(position: ReleasePosition) {
        change([...history.slice(-31), position]);
    }
    return (
        <section className="release-controls">
            <div className="row">
                <PositionReadout
                    point={current}
                    expanded={precise}
                    toggle={() => showPosition(!precise)}
                    label="Release position"
                >
                    {spotLabel(current)} · {open ? 'Open water' : 'Near shore'}
                </PositionReadout>
                {chooseArea && <button onClick={chooseArea}>Choose area</button>}
                <button aria-expanded={map} onClick={() => setMap(!map)}>{map ? 'Close map' : 'Choose spot'}</button>
            </div>
            {map && <ReleaseMap world={world} move={(water) => place({ ...current, ...water, site: -1 })} />}
            <div className="row">
                <button
                    disabled={current.site >= 0 && sites.length < 2}
                    onClick={() => place({ ...current, ...sites[next].water, site: next })}
                >
                    Next spot
                </button>
                <button onClick={() => place({ ...current, turns: (current.turns + 1) % 4 })}>Turn fish</button>
                <button disabled={history.length < 2} onClick={() => change(history.slice(0, -1))}>
                    Undo placement
                </button>
            </div>
        </section>
    );
}

interface SwimAreaProps {
    readonly world: FjordWorld;
    readonly originalRoute?: string;
    readonly item: WorldObject;
    readonly history: readonly ReleasePosition[];
    readonly place: (history: readonly ReleasePosition[]) => void;
}

const center = { x: 0, z: 0 };

export function SwimArea({ world, originalRoute, item, history, place }: SwimAreaProps) {
    const last = history.at(-1);
    function preview(point: GroundPoint) {
        const fit = resolveSwimFit(world, item, point);
        if (!fit) {
            const blocked =
                'Copy needs a clear south bank. Back keeps edits. A successful preview measures from its new pin.';
            return originalRoute
                ? blocked + ' Cancel drops edits. For the original, ' + originalRoute +
                    ' → Powers → Swim → View. Tap open water nearby.'
                : blocked + ' Try deeper water near shore.';
        }
        const position = { ...fit.sites[0].water, site: 0, fit, pin: point, turns: last?.turns ?? item.turns };
        if (last?.x !== position.x || last.z !== position.z) {
            place([...history.slice(-31), position]);
        }
        else {
            place([...history.slice(0, -1), position]);
        }
    }
    return (
        <AreaPicker
            world={world}
            start={last ?? center}
            issue=""
            hint={'Pick water. We’ll look for a clear spot within ' + lagoonSearchRadius + ' m.'}
            preview={preview}
        />
    );
}
