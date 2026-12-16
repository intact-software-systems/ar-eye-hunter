import * as THREE from 'three';

import type { GroundPoint } from '../../world/fjord-world.ts';

export class FogLamps extends THREE.Group {
    private readonly bulbs: { light: THREE.PointLight; halo: ReturnType<typeof createFogHalo>; }[] = [];
    private readonly fog = { value: 0 };
    private activeBulbs = 0;

    illuminate(density: number) {
        this.fog.value = density;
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

    lightHome(house: THREE.Group) {
        for (const child of house.children) {
            if (child instanceof THREE.PointLight) {
                const halo = createFogHalo(child.color, this.fog);
                halo.scale.setScalar(.8);
                child.add(halo);
            }
        }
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
