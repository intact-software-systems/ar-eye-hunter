import { useState } from 'react';
import type { SoundBank } from '../controls/sound-bank.ts';
import { createTrout } from '../drawing/create-trout.ts';
import { swimClearance } from '../play/swim.ts';
import { Stage } from '../scene/stage.tsx';
import { createTerrain } from '../terrain/landscapes.ts';
import { lagoonSites } from '../terrain/swimming-water.ts';
import { createObject, createWorld, type WorldObject } from '../world/fjord-world.ts';
import { openStudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';

function lagoon() {
    const world = createWorld('lagoon-demo');
    const terrain = createTerrain('Archipelago', 256, 715);
    const trout = { ...createObject(world, 'trout', { x: 0, z: 0 }), sketch: createTrout(), solid: false, speed: 2 };
    const [site] = lagoonSites(terrain, swimClearance(trout));
    const swimmer: WorldObject = {
        ...trout,
        ...site.water,
        swim: { mode: 'Stay nearby', personality: 'Playful', radius: 4, route: [] }
    };
    return openStudioView({ ...world, objects: [swimmer], terrain }, true);
}

export function LagoonDemo({ studio, audio, close }: { studio: Studio; audio: SoundBank; close: () => void; }) {
    const [view] = useState(lagoon);
    return (
        <div className="studio play">
            <Stage studio={studio} audio={audio} view={view} backHome={close} />
        </div>
    );
}
