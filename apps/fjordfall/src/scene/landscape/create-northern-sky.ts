import * as THREE from 'three';

// A camera-centred sky at the far clip plane. Opaque terrain occludes it before shading.
export function createNorthernSky(sky: THREE.Color, mist: THREE.Color) {
    const material = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
            sky: { value: sky },
            mist: { value: mist },
            aurora: { value: 0 },
            drift: { value: 0 },
            twilight: { value: 0 },
            detail: { value: true },
            clearSky: { value: true },
            sunward: { value: new THREE.Vector3() }
        },
        vertexShader: `
            varying vec3 direction;
            void main() {
                direction = position;
                vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
                gl_Position = clip.xyww;
            }`,
        fragmentShader: `
            varying vec3 direction;
            uniform vec3 sky, mist, sunward;
            uniform float drift, aurora, twilight;
            uniform bool detail, clearSky;

            float stars(vec3 ray) {
                vec3 grid = ray * 115.;
                vec3 cell = floor(grid);
                float seed = fract(sin(dot(cell, vec3(12.97, 78.23, 37.71))) * 4375.8);
                return step(.968, seed) * (1. - smoothstep(.04, .23, length(fract(grid) - .5)));
            }

            vec3 curtains(vec3 ray) {
                float t = drift * .12;
                float fold = sin(6. * ray.x + 3. * ray.z + t) + .4 * sin(15. * ray.z - t);
                float base = .16 + .065 * fold;
                float h = ray.y - base;
                float ribbon = smoothstep(-.04, .01, h) * exp(-max(0., h) * 9.);
                float strands = detail ? .78 + .22 * sin(145. * ray.x + 33. * fold + t) : .8;
                return ribbon * strands * mix(vec3(.025,.62,.38), vec3(.31,.10,.78), smoothstep(.02,.23,h));
            }

            void main() {
                vec3 ray = normalize(direction);
                float altitude = smoothstep(-.035, .43, ray.y);
                vec3 zenith = mix(sky * vec3(.44,.66,.93), vec3(.095,.105,.31), twilight);
                vec3 color = mix(mist, zenith, altitude);
                if (clearSky && ray.y > 0.) {
                    float light = max(0., dot(ray, sunward));
                    vec3 halo = mix(vec3(1.,.61,.25), vec3(.36,.55,.8), aurora);
                    color += halo * (pow(light, 18.) * .45 + smoothstep(.997,.998,light));
                    if (aurora > 0.) {
                        vec3 glow = curtains(ray);
                        if (detail) glow += stars(ray) * vec3(.69,.87,1.);
                        color += aurora * smoothstep(0.,.12,ray.y) * glow;
                    }
                }
                gl_FragColor = vec4(color, 1.);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
            }`
    });
    const dome = new THREE.Mesh(new THREE.BoxGeometry(), material);
    dome.frustumCulled = false;
    dome.renderOrder = 100;
    dome.visible = false;
    return dome;
}
