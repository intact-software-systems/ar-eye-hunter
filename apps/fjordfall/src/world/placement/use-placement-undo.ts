import { useState } from 'react';

import type { WorldObject } from '../fjord-world.ts';
import type { Studio } from '../studio.ts';

export function usePlacementUndo(studio: Studio, item: WorldObject) {
    const { draft, missingSurface } = studio.snapshot();
    const step = { item, draft, missingSurface };
    const [steps, remember] = useState([step]);
    const last = steps.at(-1)!;
    if (last.item !== item) {
        remember(last.item.id === item.id ? [...steps.slice(-32), step] : [step]);
    }
    else if (last.missingSurface !== missingSurface) {
        // A failed search updates the current point without moving it.
        remember([...steps.slice(0, -1), step]);
    }
    const prior = steps.at(-2);
    if (!prior) {
        return;
    }
    return () => {
        studio.preview(prior.item, {
            missingSurface: prior.missingSurface,
            restore: true,
            power: prior.draft !== draft
        });
        const restored = studio.snapshot();
        if (restored.pending === prior.item) {
            remember([...steps.slice(0, -2), { ...prior, draft: restored.draft }]);
        }
    };
}
