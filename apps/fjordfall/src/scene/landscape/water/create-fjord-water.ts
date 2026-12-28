import * as THREE from 'three';

import { coveWaterLevel } from '../../../world/cove.ts';

export function createWaterSurface() {
    const water = new THREE.Mesh(
        new THREE.PlaneGeometry(220, 220),
        new THREE.MeshBasicMaterial({
            color: 0x238399,
            transparent: true,
            opacity: .19,
            side: THREE.DoubleSide,
            depthWrite: false
        })
    );
    water.position.y = coveWaterLevel;
    water.rotation.x = -Math.PI / 2;
    return water;
}

// A single pass reflects the sky, stepped mountain skyline and the underside of the bridge.
export function createFjordWater() {
    const material = new THREE.ShaderMaterial({
        fog: true,
        transparent: true,
        depthWrite: false,
        uniforms: {
            ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
            time: { value: 0 },
            detail: { value: 0 }
        },
        vertexShader: `
            #include <fog_pars_vertex>
            varying vec3 surface;
            void main() {
                surface = (modelMatrix * vec4(position, 1.0)).xyz;
                vec4 mvPosition = viewMatrix * vec4(surface, 1.0);
                gl_Position = projectionMatrix * mvPosition;
                #include <fog_vertex>
            }
        `,
        fragmentShader: `
            #include <fog_pars_fragment>
            varying vec3 surface;
            uniform float time;
            uniform float detail;

            vec3 environment(vec3 ray) {
                float elevation = max(0.001, ray.y);
                vec2 crossing = surface.xz + ray.xz * (2.93 / elevation);
                if (abs(crossing.x) < 3.0 && abs(crossing.y + 14.0) < 8.0) {
                    return vec3(0.08, 0.095, 0.11);
                }
                vec2 horizon = surface.xz + ray.xz * 78.0;
                float angle = atan(horizon.y + 10.0, horizon.x);
                float ridge = 0.38 + 0.13 * sin(7.0 * angle) + 0.04 * sin(33.0 * angle);
                float outline = floor(24.0 * ridge) / 24.0;
                vec3 sky = mix(vec3(1.0, 0.76, 0.55), vec3(0.19, 0.48, 0.88), smoothstep(0.0, 0.57, elevation));
                return mix(vec3(0.15, 0.27, 0.33), sky, smoothstep(outline - 0.04, outline, elevation));
            }
            void main() {
                vec2 p = floor(surface.xz * vec2(3.0, 9.0)) / vec2(3.0, 9.0);
                float swell = sin(p.x * 0.85 + p.y * 3.6 + time * 1.5);
                float ripple = sin(p.x * 1.9 - p.y * 6.5 - time * 1.13);
                float fine = detail * sin(p.x * 2.8 + p.y * 11.2 + time * 2.5);
                vec3 normal = normalize(vec3(0.045 * ripple, 1.0, 0.075 * swell + fine * 0.035));
                vec3 eye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])
                                         : normalize(cameraPosition - surface);
                vec3 ray = reflect(-eye, normal);
                float fresnel = 0.19 + 0.58 * pow(1.0 - clamp(dot(normal, eye), 0.0, 1.0), 3.0);
                float sun = pow(max(0.0, dot(ray, normalize(vec3(8.0, 7.0, 5.0)))), 180.0);
                vec3 water = mix(vec3(0.012, 0.18, 0.25), vec3(0.025, 0.35, 0.39), 0.5 + 0.24 * (swell + ripple));
                vec3 colour = mix(water, environment(ray), fresnel);
                float shade = 1.0 - 0.32 * (1.0 - smoothstep(2.8, 4.8, abs(surface.x + 1.4)))
                                           * (1.0 - smoothstep(7.9, 8.8, abs(surface.z + 14.0)));
                gl_FragColor = vec4(colour * shade + vec3(1.0, 0.89, 0.63) * sun, 0.2 + fresnel * 0.48);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
                #include <fog_fragment>
            }
        `
    });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(220, 220), material);
    water.name = 'Fjord water';
    water.position.y = coveWaterLevel;
    water.rotation.x = -Math.PI / 2;
    return water;
}
