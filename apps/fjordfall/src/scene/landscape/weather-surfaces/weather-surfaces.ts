import * as THREE from 'three';

import type { Terrain } from '../../../terrain/landscapes.ts';
import type { Cell } from '../../../terrain/voxel-world.ts';
import type { CreationMesh } from '../../creations/creation-mesh.ts';
import type { Daylight } from '../daylight.ts';
import type { WeatherShelter } from '../weather-shelter.ts';
import { CompanionDrops } from './companion-drops.ts';
import { Puddles } from './puddles.ts';
import { SnowTracks } from './snow-tracks.ts';

export interface SurfaceView {
    readonly center: THREE.Vector3;
    readonly level: number;
    readonly reduced: boolean;
    readonly sky: THREE.Color;
    readonly walker: Cell | undefined;
    readonly companion: CreationMesh | undefined;
    readonly tick: number;
    readonly weather: Daylight['precipitation'];
}

export class WeatherSurfaces extends THREE.Group {
    readonly puddles = new Puddles();
    readonly tracks = new SnowTracks();
    readonly drops = new CompanionDrops();
    private terrain?: Terrain;
    private tick = -1;
    private saturation = 0;
    private readonly shelter: WeatherShelter;

    constructor(shelter: WeatherShelter) {
        super();
        this.shelter = shelter;
        this.visible = false;
        this.add(this.puddles, this.tracks, this.drops);
    }

    draw(terrain: Terrain | undefined, view: SurfaceView) {
        const { tick, weather, companion } = view;
        this.visible = !!terrain;
        if (this.terrain !== terrain || tick < this.tick) {
            this.terrain = terrain;
            this.tick = -1;
            this.tracks.reset();
            this.saturation = 0;
        }
        if (!terrain) {
            return;
        }
        const elapsed = tick - Math.max(0, this.tick);
        this.saturation = THREE.MathUtils.clamp(this.saturation + elapsed / (weather === 'Rain' ? 180 : -360), 0, 1);
        const friend = companion?.root.visible && companion.root.position.distanceToSquared(view.center) < 64
            ? companion
            : undefined;
        this.puddles.draw({ terrain, view, shelter: this.shelter, fill: this.saturation });
        this.drops.draw(friend, view, this.shelter);
        this.tracks.advance(terrain, view, friend);
        this.tracks.draw(view);
        this.tick = tick;
    }
}
