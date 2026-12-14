import { useState } from 'react';

import type { SwimPoint } from '../play/swim.ts';
import type { Destination } from '../world/release-creation.ts';
import { moveLoop, type ReleasePosition } from './release-position.tsx';

interface SwimHistory {
    readonly placements: readonly ReleasePosition[];
    readonly loops: readonly (readonly SwimPoint[])[];
}

const empty: SwimHistory = { placements: [], loops: [] };
const emptyRoute: readonly SwimPoint[] = [];

export function useSwimRoutes(destination: Destination) {
    const [worlds, setWorlds] = useState(new Map<Destination, SwimHistory>());
    const current = worlds.get(destination) ?? empty;
    function save(name: Destination, history: SwimHistory) {
        setWorlds((previous) => new Map(previous).set(name, history));
    }
    return {
        route: current.loops.at(-1) ?? emptyRoute,
        placements: (name: Destination) => worlds.get(name)?.placements ?? empty.placements,
        has: (name: Destination) => !!worlds.get(name)?.loops.length,
        change(points: readonly SwimPoint[], placements: readonly ReleasePosition[]) {
            save(destination, { placements, loops: points.length ? [...current.loops.slice(-63), points] : [] });
        },
        undo() {
            save(destination, { ...current, loops: current.loops.slice(0, -1) });
        },
        move(name: Destination, placements: readonly ReleasePosition[]) {
            const previous = worlds.get(name) ?? empty;
            const from = previous.placements.at(-1);
            const to = placements.at(-1)!;
            const loops = from ? previous.loops.map((points) => moveLoop(points, from, to)) : previous.loops;
            save(name, { placements, loops });
        }
    };
}
