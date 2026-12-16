import type { ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import type { ResidentName } from '../../terrain/residents.ts';
import { Bramble } from './bramble.ts';
import { Glim } from './glim.ts';
import { Kite } from './kite.ts';
import { ResidentParts, type ResidentPose } from './resident-parts.ts';
import { Skim } from './skim.ts';
import { Tumble } from './tumble.ts';

export class ResidentActor {
    private readonly parts = new ResidentParts();
    readonly root = this.parts.root;
    readonly face = this.parts.face;
    private readonly character;

    constructor(name: Exclude<ResidentName, 'Pip'>) {
        this.root.name = name;
        const characters = { Skim, Tumble, Glim, Bramble, Kite };
        this.character = new characters[name](this.parts);
        this.react({ tick: 0, elapsed: Infinity, reduced: false, night: false });
    }

    load(models: ThreeRigidModels, redraw: () => void) {
        return this.parts.load(models, redraw);
    }

    react(pose: ResidentPose) {
        // Keep the demonstration clock running across arrivals and departures.
        this.character.pose({ ...pose, tick: pose.reduced || pose.crossingMetres !== undefined ? 0 : pose.tick % 300 });
    }

    dispose() {
        this.parts.dispose();
    }
}
