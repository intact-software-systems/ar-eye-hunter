import * as THREE from 'three';

export const northernSky = `
uniform vec3 sky, mist, sunward;
uniform float drift, aurora, twilight, storm, rainbow, meteors;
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

vec3 stormBank(vec3 ray, vec3 color) {
    vec2 p = ray.xz * (4. / (.25 + max(ray.y,0.))) + vec2(drift*.31,0.);
    float fold = sin(p.x+.5*sin(p.y*2.)) + .55*cos(p.x*1.7+p.y);
    if(detail) fold += .23*sin(3.5*p.x-2.*p.y);
    float height = ray.y - .12 + .048*fold;
    float cover = smoothstep(-.09,.015,height);
    vec3 underside = mist * mix(vec3(.14,.20,.32),vec3(.54,.58,.67),.5+.27*fold);
    vec3 rim = mist * .22 * (1.-smoothstep(0.,.065,abs(height+.04)));
    return mix(color, underside, cover) + rim;
}

vec4 spectrum(vec3 ray) {
    float radius = length(ray.xy+vec2(.015,.037));
    float band = (radius-.215)/.034;
    vec3 pigment = .54+.46*cos(4.6*band+vec3(-4.6,-2.25,0.));
    float edge = 1.-smoothstep(.28,.69,abs(band-.5));
    float glow = .1*(1.-smoothstep(.1,1.5,abs(band-.5)));
    return vec4(mix(vec3(.4),pigment,.93)+glow,edge);
}

vec3 meteorTrail(vec2 point, float phase) {
    vec2 axis = vec2(.83,-.56);
    float progress = fract(phase);
    vec2 offset = point - axis*(progress-.5)*.35;
    float tail = -dot(offset,axis);
    float width = abs(dot(offset,vec2(-axis.y,axis.x)));
    float fade = 1.-smoothstep(0.,.16,tail);
    float core = 1.-smoothstep(.0008,.0038,length(offset));
    float line = (1.-smoothstep(.0002,.0027,width))*smoothstep(-.003,0.,tail)*fade;
    float haze = 1.-smoothstep(0.,.018,length(offset));
    float life = smoothstep(0.,.25,progress)*(1.-smoothstep(.74,1.,progress));
    return life*(vec3(.92,1.,1.)*line + vec3(1.,.93,.72)*(core+.43*haze));
}

vec3 northernSky(vec3 ray) {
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
    if (storm > 0.) color = mix(color,stormBank(ray,color),storm);
    if (rainbow > 0. && ray.z < 0.) {
        vec4 bow = spectrum(ray);
        color = mix(color,bow.rgb, .60*rainbow*bow.a*smoothstep(.01,.1,ray.y));
    }
    if (meteors > 0. && ray.y > 0.) {
        vec2 point = vec2(atan(ray.x,-ray.z),ray.y);
        vec3 trails = meteorTrail(point-vec2(-.05,.16),.48+drift*.14);
        trails += .72*meteorTrail(point-vec2(.13,.24),.4+drift*.095);
        trails += .56*meteorTrail(point-vec2(-.33,.29),.65+drift*.11);
        color += meteors*trails;
    }
    return color;
}`;

// A camera-centred sky at the far clip plane. Opaque terrain occludes it before shading.
export function createNorthernSky(sky: THREE.Color, mist: THREE.Color) {
    const material = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
            sky: { value: sky },
            mist: { value: mist },
            aurora: { value: 0 },
            storm: { value: 0 },
            rainbow: { value: 0 },
            meteors: { value: 0 },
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
            ${northernSky}
            void main() {
                gl_FragColor = vec4(northernSky(normalize(direction)), 1.);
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
