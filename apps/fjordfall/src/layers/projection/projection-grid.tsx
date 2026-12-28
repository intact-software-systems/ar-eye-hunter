import { useState } from 'react';

import type { WorldObject } from '../../world/fjord-world.ts';
import {
    projectBlocks,
    resolveDrawingSide,
    sides
} from './block-projections.ts';
import { ProjectionCanvas, type ProjectionSample } from './projection-canvas.tsx';
import { texturePreview } from './texture-preview.ts';

interface ProjectionGridProps {
    readonly sample?: (side: typeof sides[number], points: readonly number[]) => ProjectionSample;
    readonly item: WorldObject;
    readonly views: ReturnType<typeof projectBlocks>;
    readonly apply: (side: typeof sides[number], points: number[]) => void;
}

export function ProjectionGrid({ item, views, apply, sample }: ProjectionGridProps) {
    const [single, expand] = useState('');
    const drawingSide = resolveDrawingSide(item.forward);
    return (
        <div className="projection-grid" data-single={!!single}>
            {sides.filter((side) => !single || side === single).map((side) => (
                <section key={side}>
                    <button
                        aria-description={side === drawingSide ? side + ' · Drawing side' : undefined}
                        aria-label={single ? 'All views' : 'Expand ' + side}
                        onClick={() => expand(single ? '' : side)}
                    >
                        <span>{side} {single ? '· All views' : '↗'}</span>
                        {side === drawingSide && <span className="drawing-side">Drawing side</span>}
                    </button>
                    <div>
                        <ProjectionCanvas
                            side={side}
                            view={views[side]}
                            palette={item.sketch.palette}
                            texture={texturePreview(item, views[side])}
                            sample={sample && ((points) => sample(side, points))}
                            apply={(points) => apply(side, points)}
                        />
                    </div>
                </section>
            ))}
        </div>
    );
}
