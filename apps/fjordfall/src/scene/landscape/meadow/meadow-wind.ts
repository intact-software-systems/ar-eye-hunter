import * as THREE from 'three';

import type { Daylight } from '../daylight.ts';
import type { Plant } from './compute-meadow.ts';

export const meadowWind = `
const vec2 breeze = vec2(.96,-.28);
float gust(vec2 root, float t){
    float front = 1.65*t - .46*dot(root,breeze);
    float pulse = smoothstep(-.48,.94,sin(front));
    return .09 + pulse * (.76 + .15*sin(front*3. + root.y*.4));
}
`;

const bend = `
#include <begin_vertex>
vec2 root=instanceMatrix[3].xz;
transformed*=1.-smoothstep(reach-8.,reach,distance(root,cameraPosition.xz));
float force=gust(root, drift-lag);
float tip=max(transformed.y-stem,0.);
vec2 lean=breeze*force*tip*flex;
if (loose) {
    float age=fract((drift-.46/1.65*dot(root,breeze))*1.65/6.283185);
    transformed*=smoothstep(0.,.09,age)*(1.-smoothstep(.76,1.,age));
    transformed.y+=.18*sin(age*14.)-.92*age;
    lean=breeze*(age*5.5+.12)+vec2(.28,.96)*.32*sin(age*8.);
}
// Undo each plant's yaw and scale so every tip travels downwind.
transformed.xz+=vec2(dot(instanceMatrix[0].xz,lean),dot(instanceMatrix[2].xz,lean))
    / dot(instanceMatrix[0].xz,instanceMatrix[0].xz);
`;

export function createMeadowMaterial(kind: Plant, daylight: Daylight, reach: THREE.Uniform<number>) {
    const pine = kind === 'Pine';
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, {
            drift: daylight.atmosphere.material.uniforms.drift,
            reach,
            lag: { value: pine ? .36 : 0 },
            stem: { value: pine ? .72 : 0 },
            flex: { value: pine ? .135 : .48 },
            loose: { value: kind === 'Leaf' }
        });
        shader.vertexShader = meadowWind + 'uniform float reach, drift, lag, stem, flex; uniform bool loose;\n' +
            shader.vertexShader.replace('#include <begin_vertex>', bend);
    };
    return material;
}
