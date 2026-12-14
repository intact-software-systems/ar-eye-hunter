import { useState } from 'react';
import type { SwimPoint } from '../play/swim.ts';
import type { Destination } from '../world/release-creation.ts';
import { moveLoop, type ReleasePosition } from './release-position.tsx';

const empty: readonly SwimPoint[] = [];
export function useSwimRoutes(destination: Destination) {
    const [routes, setRoutes] = useState(new Map<Destination, readonly (readonly SwimPoint[])[]>());
    const history = routes.get(destination) ?? [];
    function save(next: readonly (readonly SwimPoint[])[]) {
        setRoutes((previous) => new Map(previous).set(destination, next));
    }
    return {
        route: history.at(-1) ?? empty,
        has: (name: Destination) => !!routes.get(name)?.length,
        reset: () => setRoutes(new Map()),
        change(points: readonly SwimPoint[]) {
            save(points.length ? [...history.slice(-63), points] : []);
        },
        undo() {
            save(history.slice(0, -1));
        },
        move(from: ReleasePosition, to: ReleasePosition) {
            save(history.map((points) => moveLoop(points, from, to)));
        }
    };
}
