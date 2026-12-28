import * as THREE from 'three';

import type { Terrain } from '../../../terrain/landscapes.ts';
import type { Plant } from './compute-meadow.ts';

export interface MeadowWind {
    readonly pressure: THREE.Uniform<THREE.Vector4>;
    readonly season: THREE.Uniform<number>;
    readonly drift: THREE.IUniform<number>;
    readonly focus: THREE.Uniform<THREE.Vector2>;
}

export const breeze = { x: .96, z: -.28 } as const;

export const meadowWind = `
const vec2 breeze = vec2(${breeze.x},${breeze.z});
float gust(vec2 root, float t){
    float front = 1.65*t - .46*dot(root,breeze);
    float pulse = smoothstep(-.48,.94,sin(front));
    return .09 + pulse * (.76 + .15*sin(front*3. + root.y*.4));
}
`;

export function resolveLeafSeason(season: Terrain['season']) {
    return season ? { Spring: 1, Summer: 0, Autumn: 2, Winter: 3 }[season] : 0;
}

const foliage = `
#include <color_vertex>
#ifdef USE_COLOR
    float variation = fract(dot(instanceMatrix[3].xz,vec2(.71,.37)));
    if (leafSeason==1 && (loose || (blossom && position.y>.29 && color.g<max(color.r,color.b)))) {
        vColor.rgb=mix(vec3(1.,.12,.38),vec3(1.,.86,.94),variation);
    }
    if (leafSeason==2 && (loose || color.g>color.r)) {
        vec3 maple=mix(vec3(.85,.115,.025),vec3(.98,.58,.03),variation);
        vColor.rgb=maple*(.43+color.g);
    }
    if (leafSeason==3) {
        float frost=tree ? smoothstep(.53,1.15,position.y) : smoothstep(.01,.34,position.y);
        vColor.rgb=mix(vColor.rgb,vec3(.67,.83,1.),frost*.94);
    }
#endif
`;

const bend = `
#include <begin_vertex>
vec2 root=instanceMatrix[3].xz;
transformed*=1.-smoothstep(reach-8.,reach,distance(root,focus));
float force=gust(root, drift-lag);
float tip=max(transformed.y-stem,0.);
vec2 lean=breeze*force*tip*flex;
if (grass && pressure.z>0. && abs(instanceMatrix[3].y-pressure.w)<.1) {
    vec2 offset=root-pressure.xy;
    float press=(1.-smoothstep(.08,.53,length(offset)))*pressure.z;
    transformed.y-=tip*.74*press;
    lean+=offset*tip*press*2.;
}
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

export function createMeadowMaterial(kind: Plant, wind: MeadowWind, reach: THREE.Uniform<number>) {
    const pine = kind === 'Pine';
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, {
            drift: wind.drift,
            pressure: wind.pressure,
            grass: { value: kind === 'Grass' },
            leafSeason: wind.season,
            blossom: { value: kind === 'Flowers' },
            tree: { value: pine },
            focus: wind.focus,
            reach,
            lag: { value: pine ? .36 : 0 },
            stem: { value: pine ? .72 : 0 },
            flex: { value: pine ? .135 : .48 },
            loose: { value: kind === 'Leaf' }
        });
        shader.vertexShader = meadowWind +
            'uniform vec4 pressure; uniform bool grass; uniform int leafSeason; uniform bool tree, blossom; uniform vec2 focus; uniform float reach, drift, lag, stem, flex; uniform bool loose;\n' +
            shader.vertexShader.replace('#include <color_vertex>', foliage).replace('#include <begin_vertex>', bend);
    };
    return material;
}
