import * as THREE from 'three';

import type { Terrain } from '../../../terrain/landscapes.ts';

export const fjordLandmarks = {
    Fjordfall: ['Cabin', 'Waterfall', 'Bridge'],
    Archipelago: ['Boathouse', 'Jetty', 'Mooring', 'Lighthouse'],
    Highlands: ['Crossing', 'Cairn', 'Heather', 'Trail'],
    Snowlands: ['FrostPine', 'Lantern', 'SnowCabin', 'IceEdge'],
    Grasslands: ['Fence', 'Barn', 'Windmill'],
    'Sky Islands': ['Cloud', 'Ruin', 'Turbine', 'Stream'],
    'Blank world': []
} as const satisfies Record<Terrain['landscape'], readonly string[]>;

export type FjordLandmark = typeof fjordLandmarks[keyof typeof fjordLandmarks][number];

export interface LandmarkAssembly {
    readonly root: THREE.Group;
    readonly rotor: THREE.Group | undefined;
}

// Geometry and paint belong to the caller's rigid-model reservation.
export function createLandmark(source: THREE.Group, name: FjordLandmark): LandmarkAssembly | undefined {
    const body = source.getObjectByName(name);
    if (!(body instanceof THREE.Mesh) || !body.geometry.hasAttribute('color')) {
        return;
    }
    const root = new THREE.Group();
    root.add(body.clone());
    if (name !== 'Windmill' && name !== 'Turbine') {
        return { root, rotor: undefined };
    }
    const blades = source.getObjectByName(name + 'Rotor');
    if (!(blades instanceof THREE.Mesh) || !blades.geometry.hasAttribute('color')) {
        return;
    }
    const rotor = new THREE.Group();
    if (name === 'Windmill') {
        rotor.position.set(0, 4.2, 1.35);
    }
    else {
        rotor.position.set(0, 5.2, .6);
    }
    const sails = blades.clone();
    sails.position.sub(rotor.position);
    rotor.add(sails);
    root.add(rotor);
    return { root, rotor };
}
