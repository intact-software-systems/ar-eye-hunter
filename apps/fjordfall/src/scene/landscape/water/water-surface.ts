import * as THREE from 'three';

import { northernSky } from '../create-northern-sky.ts';
import type { Daylight } from '../daylight.ts';
import { meadowWind } from '../meadow/meadow-wind.ts';

const surface = `
varying vec4 banks;
varying vec3 waterPoint;
varying float layers;
`;

const highlights = `
if (layers > 0.) {
    vec2 p = waterPoint.xz;
    float swell = sin(.9*p.x + 4.2*p.y + 1.3*drift);
    float ripple = sin(3.1*p.x - 7.5*p.y - drift + swell);
    float breezeStrength = meadow ? gust(p,drift) : 0.;
    float ripples=sin(8.*dot(p,breeze)-7.*drift+.35*swell);
    ripple=mix(ripple,ripples,breezeStrength);
    float edge = min(min(banks.x, banks.y), min(banks.z, banks.w));
    float foam = 1. - smoothstep(.025, .11, edge + .03*swell + .023*ripple);
    vec3 eye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])
                              : normalize(cameraPosition - waterPoint);
    vec3 ray = reflect(-eye, normalize(vec3(.06*ripple, 1., .085*swell)));
    float gleam = sunGlint * smoothstep(.975, .999, dot(ray, sunward))
                * smoothstep(.65, 1., ripple*swell) * smoothstep(.0,.04, reflectedLight.directDiffuse.b);
    float mirror = reflections ? .12 + .48*pow(1. - clamp(eye.y,0.,1.), 3.) : 0.;
    if (reflections) outgoingLight = mix(outgoingLight, northernSky(ray), mirror);
    outgoingLight+=vec3(.11,.19,.16)*breezeStrength*smoothstep(.15,.93,ripples);
    outgoingLight += vec3(1.,.92,.68)*gleam;
    if (fineRipples) {
        float nearWater = 1. - smoothstep(5., 16., distance(cameraPosition, waterPoint));
        float crest = sin(22.*dot(p,breeze) - 8.*drift + 1.4*ripple + swell);
        float crossing = sin(11.*p.x + 14.*p.y - 4.*drift + ripples);
        float flecks = smoothstep(.66, .99, crest) * smoothstep(-.25, 1., crossing + .6*swell);
        outgoingLight += vec3(.24,.39,.42) * sky.b * nearWater * flecks;
    }
    outgoingLight = mix(outgoingLight, vec3(.68,.96,1.)*(.14 + .86*sky.b), .78*foam);
    diffuseColor.a = .12 + .16*smoothstep(1.,7.,layers) + .44*mirror + .32*foam + .24*gleam;
}
#include <opaque_fragment>
`;

export class WaterSurface extends THREE.MeshLambertMaterial {
    private readonly meadow = { value: false };
    private readonly reflections = { value: false };
    private readonly fineRipples = { value: false };
    private readonly sunGlint = { value: 0 };

    constructor(daylight: Daylight, base: THREE.MeshLambertMaterial) {
        super();
        this.copy(base);
        const sky = daylight.atmosphere.material.uniforms;
        this.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, sky, {
                meadow: this.meadow,
                reflections: this.reflections,
                fineRipples: this.fineRipples,
                sunGlint: this.sunGlint
            });
            shader.vertexShader = toSurfaceShader(shader.vertexShader);
            shader.fragmentShader = surface + northernSky + meadowWind + 'uniform bool meadow; ' +
                'uniform bool reflections, fineRipples; uniform float sunGlint;\n' +
                shader.fragmentShader.replace('#include <opaque_fragment>', highlights);
        };
    }

    illuminate(daylight: Daylight, level: number, meadow: boolean) {
        this.meadow.value = meadow;
        this.reflections.value = level >= 2;
        this.fineRipples.value = level === 3;
        this.sunGlint.value = daylight.atmosphere.material.uniforms.clearSky.value
            ? THREE.MathUtils.smoothstep(daylight.sun.intensity, .3, 2.8)
            : 0;
    }
}

export function createLakeIce() {
    const ice = new THREE.MeshLambertMaterial({
        transparent: true,
        depthWrite: false,
        color: 0x96e7ff,
        opacity: .46
    });
    ice.onBeforeCompile = (shader) => {
        shader.vertexShader = toSurfaceShader(shader.vertexShader);
        shader.fragmentShader = surface + shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `
            if (layers > 0.) {
                vec2 p = waterPoint.xz;
                float edge = min(min(banks.x,banks.y), min(banks.z,banks.w));
                float seam = abs(fract(dot(p,vec2(.42,.19)) + .06*sin(p.y*4.) + .025*sin(p.x*8.))-.5);
                float line = (1.-smoothstep(.004,.015,seam))*smoothstep(.1,.8,sin(p.y*2.-p.x));
                float frost = max(line,1.-smoothstep(.05,.28,edge+.052*sin(7.*p.y+3.*p.x)));
                outgoingLight *= mix(vec3(.87,.96,1.), vec3(2.7,1.37,1.15), frost);
                diffuseColor.a += .28*frost;
            }
            #include <opaque_fragment>`
        );
    };
    return ice;
}

function toSurfaceShader(vertexShader: string) {
    return surface + 'attribute vec4 bankDistance; attribute float waterDepth;\n' +
        vertexShader.replace(
            '#include <uv_vertex>',
            `
                    #include <uv_vertex>
                    banks = bankDistance;
                    layers = waterDepth;
                    waterPoint = position;`
        );
}
