import type { SwimPoint } from '../play/swim.ts';
import type { GroundPoint } from '../world/fjord-world.ts';

export interface ReleasePosition extends GroundPoint {
    readonly site: number;
    readonly turns: number;
}
export function moveLoop(route: readonly SwimPoint[], from: ReleasePosition, to: ReleasePosition) {
    const turn = (to.turns - from.turns + 4) % 4;
    return route.map((point) => {
        let x = point.x - from.x, z = point.z - from.z;
        for (let i = 0; i < turn; i++) {
            [x, z] = [z, -x];
        }
        return { x: to.x + x, z: to.z + z, depth: point.depth };
    });
}
interface PositionProps {
    readonly history: readonly ReleasePosition[];
    readonly sites: readonly { water: GroundPoint; }[];
    readonly change: (history: readonly ReleasePosition[]) => void;
}
export function ReleaseControls({ history, sites, change }: PositionProps) {
    const current = history.at(-1)!;
    const next = (current.site + 1) % sites.length;
    function place(position: ReleasePosition) {
        change([...history.slice(-31), position]);
    }
    return (
        <section className="release-controls">
            <output aria-label="Release position">
                Spot {current.site + 1} of {sites.length} · {current.x}, {current.z} · {current.turns * 90}°
            </output>
            <div className="row">
                <button
                    disabled={sites.length < 2}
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
