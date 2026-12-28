import * as THREE from 'three';

import type { CompanionHouse } from '../../world/companion-choice.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import { createHouseLights, fitHouseLights } from '../companions/homes/companion-house.ts';

export class FogLamps extends THREE.Group {
    private readonly bulbs: { light: THREE.PointLight; halo: ReturnType<typeof createFogHalo>; }[] = [];
    private readonly fog = { value: 0 };
    private activeBulbs = 0;
    private readonly homes = new Map<THREE.Group, CompanionHouse>();
    private readonly lit = new Map<THREE.Group, THREE.PointLight[]>();

    illuminate(density: number, camera: THREE.Vector3) {
        this.fog.value = density;
        if (this.homes.size === this.lit.size) {
            return;
        }
        let first: THREE.Group | undefined;
        let second: THREE.Group | undefined;
        for (const home of this.homes.keys()) {
            const distance = camera.distanceToSquared(home.position);
            if (!first || distance < camera.distanceToSquared(first.position)) {
                second = first;
                first = home;
            }
            else if (!second || distance < camera.distanceToSquared(second.position)) {
                second = home;
            }
        }
        if (first && second && this.lit.has(first) && this.lit.has(second)) {
            return;
        }
        const spare: THREE.PointLight[][] = [];
        for (const [home, lights] of this.lit) {
            if (home !== first && home !== second) {
                this.lit.delete(home);
                spare.push(lights);
            }
        }
        for (const home of [first, second]) {
            if (home && !this.lit.has(home)) {
                this.attachLights(home, spare.pop());
            }
        }
    }

    reset() {
        for (const { light, halo } of this.bulbs) {
            light.intensity = 0;
            halo.visible = false;
        }
        this.activeBulbs = 0;
    }

    lightDrawing(pose: GroundPoint & { readonly y: number; }, color: string) {
        if (this.activeBulbs >= 4) {
            return;
        }
        if (!this.bulbs[this.activeBulbs]) {
            const light = new THREE.PointLight(0xffffff, 0, 7);
            const halo = createFogHalo(light.color, this.fog);
            light.add(halo);
            this.bulbs.push({ light, halo });
            this.add(light);
        }
        const { light, halo } = this.bulbs[this.activeBulbs++];
        halo.visible = true;
        light.position.set(pose.x, pose.y + 1.5, pose.z);
        light.color.set(color);
        light.intensity = 9;
    }

    lightHome(house: THREE.Group, design: CompanionHouse) {
        this.homes.set(house, design);
        if (this.lit.size < 2) {
            this.attachLights(house);
        }
        return () => {
            this.homes.delete(house);
            // The removed house owns and disposes any lamps still attached to it.
            this.lit.delete(house);
        };
    }

    private attachLights(house: THREE.Group, pair?: THREE.PointLight[]) {
        const lights = pair ?? createHouseLights();
        if (!pair) {
            for (const light of lights) {
                const halo = createFogHalo(light.color, this.fog);
                halo.scale.setScalar(.8);
                light.add(halo);
            }
        }
        fitHouseLights(this.homes.get(house)!, lights);
        house.add(...lights);
        this.lit.set(house, lights);
    }
}

export function createFogHalo(color: THREE.Color, density: { value: number; }) {
    const material = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { tint: { value: color }, density },
        vertexShader: `
            varying vec2 point;
            varying float distanceToLamp;
            void main(){
                vec4 centre = modelViewMatrix[3];
                float scale = length(modelViewMatrix[0].xyz);
                point = position.xy;
                distanceToLamp = -centre.z;
                // Position the core just in front of the glass, retaining scene depth occlusion.
                centre.xyz += vec3(point*1.68,.34)*scale;
                gl_Position = projectionMatrix*centre;
            }`,
        fragmentShader: `
            varying vec2 point;
            varying float distanceToLamp;
            uniform vec3 tint;
            uniform float density;
            void main(){
                float radius = dot(point,point);
                float fog = smoothstep(.0,.075,density);
                float falloff = smoothstep(1.,4.,distanceToLamp)*(1.-smoothstep(17.,32.,distanceToLamp));
                float strength = exp(-4.5*radius)*.54 + exp(-28.*radius)*.48;
                gl_FragColor = vec4(tint, fog*strength*falloff);
                #include <colorspace_fragment>
            }`
    });
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    halo.raycast = () => {};
    halo.renderOrder = 2;
    return halo;
}
