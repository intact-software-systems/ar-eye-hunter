import * as THREE from 'three';

import type { Daylight } from '../daylight.ts';

const shallows = new THREE.Color(0x198faa);
const deep = new THREE.Color(0x07365c);
const uniforms = `
uniform float cloudShade, drift;
uniform float waves;
uniform float strength;
uniform vec3 sunlightDirection;
varying vec3 point;
`;

// Project the ripples down the refracted light direction, keeping highlights fixed in world space.
const seabed = `
if(cloudShade>0.0){
    vec2 p=point.xz-vec2(.96,-.28)*drift*1.15;
    float bank=sin(.23*p.x+.55*sin(.39*p.y))+sin(.31*p.y+.14*p.x)+.42*sin(.54*p.x-.38*p.y);
    outgoingLight*=1.-cloudShade*smoothstep(.22,1.68,bank)*vec3(1.,.82,.58);
}
if(strength>0.0 && submerged>0.0){
    vec3 beam=refract(-sunlightDirection,vec3(0.,1.,0.),0.75);
    vec2 p=point.xz-point.y*beam.xz/beam.y;
    float a=sin(3.8*p.x+waves+1.4*sin(3.1*p.y-waves));
    float b=sin(4.2*p.y-waves*0.8+1.6*sin(2.4*p.x+waves));
    float lattice=1.-smoothstep(.02,.25,abs(a+b));
    float shafts=pow(.5+.5*sin(p.x*2.+p.y*1.3+waves*.45),4.);
    outgoingLight+=vec3(.22,.92,1.)*strength*(lattice*.19+shafts*.08)*exp(-.15*submerged);
}
#include <opaque_fragment>
`;

export interface WaterView {
    readonly deepBlue?: boolean;
    readonly depth: number;
    readonly level: number;
    readonly seconds: number;
    readonly clear: boolean;
}

export class UnderwaterLight {
    private readonly uniforms = {
        drift: { value: 0 },
        cloudShade: { value: 0 },
        waves: { value: 0 },
        strength: { value: 0 },
        sunlightDirection: { value: new THREE.Vector3() },
        haze: { value: new THREE.Color() },
        skyColor: { value: new THREE.Color() }
    };
    readonly underside = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        uniforms: this.uniforms,
        vertexShader: `
            varying vec3 point;
            void main(){
                point=position;
                gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
            }`,
        fragmentShader: uniforms + `
            uniform vec3 haze;
            uniform vec3 skyColor;
            void main(){
                vec3 ray=normalize(point-cameraPosition);
                vec2 tilt=strength*.08*sin(point.zx*4.+waves+sin(point.xz*3.-waves));
                vec3 skyRay=refract(ray,normalize(vec3(tilt.x,-1.,tilt.y)),1.333);
                // Outside Snell's window the surface reflects the water below.
                float windowLight=max(0.,skyRay.y);
                float sun=pow(max(0.,dot(skyRay,sunlightDirection)),48.);
                vec3 color=mix(haze,skyColor,windowLight*.76)+vec3(.8,.96,1.)*sun*strength;
                gl_FragColor=vec4(color,1.-.65*windowLight);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
            }`
    });
    constructor(land: THREE.MeshLambertMaterial) {
        land.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, this.uniforms);
            shader.vertexShader = 'attribute float waterDepth; varying float submerged; varying vec3 point;\n' +
                shader.vertexShader.replace(
                    '#include <uv_vertex>',
                    '#include <uv_vertex>\npoint=position; submerged=waterDepth;'
                );
            shader.fragmentShader = uniforms + 'varying float submerged;\n' +
                shader.fragmentShader.replace('#include <opaque_fragment>', seabed);
        };
    }
    apply({ sun, sky, fog, ambient, atmosphere }: Daylight, view: WaterView) {
        const { depth, level, seconds, clear } = view;
        const light = this.uniforms;
        light.strength.value = 0;
        light.drift.value = atmosphere.material.uniforms.drift.value;
        light.cloudShade.value = level >= 2 && !depth
            ? THREE.MathUtils.smoothstep(sun.intensity, .8, 2.7) * (clear ? .25 : .34)
            : 0;
        if (depth === 0) {
            return;
        }
        light.skyColor.value.copy(sky);
        light.sunlightDirection.value.copy(sun.position).sub(sun.target.position).normalize();
        light.waves.value = seconds;
        const daylight = Math.min(1, sun.intensity / 2.8);
        if (level >= 2) {
            light.strength.value = daylight * (clear ? 1 : .35);
        }
        // The bell tower needs a longer sightline through the deep, clear basin.
        const absorption = 1 - Math.exp(-(view.deepBlue ? .056 : .12) * depth);
        ambient.groundColor.r += .36 * (1 - daylight);
        ambient.groundColor.g += .14 * (1 - daylight);
        const transmission = Math.exp(-.18 * depth);
        // setSunlight moves ambient intensity from .82 at midnight to 1.93 at noon.
        // Fade by twilight, even when a shower dims the directional light.
        const moonlight = 1 - THREE.MathUtils.smoothstep(ambient.intensity, .82, 1.37);
        const warmFill = moonlight * THREE.MathUtils.smoothstep(depth, 0, 2) * transmission;
        ambient.color.r += 1.1 * warmFill;
        ambient.groundColor.r += 1.1 * warmFill;
        ambient.color.g += .26 * warmFill;
        ambient.groundColor.g += .26 * warmFill;
        ambient.intensity += .85 * (1 - daylight) * transmission;
        fog.density += (view.deepBlue ? .015 : .038) + .052 * absorption;
        fog.color.copy(shallows).lerp(deep, absorption).multiplyScalar(.24 + .76 * daylight);
        light.haze.value.copy(fog.color);
        sky.copy(fog.color);
        sun.color.r *= 1 - .85 * absorption;
        sun.color.g *= 1 - .28 * absorption;
        sun.intensity *= 1 - .72 * absorption;
    }
}
