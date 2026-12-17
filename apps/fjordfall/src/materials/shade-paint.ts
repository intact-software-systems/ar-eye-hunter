import type { MeshLambertMaterial } from 'three';

import { BLOCK_SIZE } from '../drawing/extrusion.ts';
import { drawingStyles, type PaintProperties } from '../drawing/palette.ts';

function styleId(style: NonNullable<PaintProperties['style']>) {
    return (drawingStyles.indexOf(style) + 1).toFixed(1);
}

// Project in rest space before swimming or posing. Large motifs cross block seams.
const coordinates = `
#include <uv_vertex>
vPaintFinish = paintFinish;
// Recover the original half-block lattice. The smooth mesh moves less than a quarter block.
vec3 rest = floor(position * ${(2 / BLOCK_SIZE).toFixed(1)} + .5) * .5;
vGrain = paintAxis < .5 ? rest.zy : paintAxis < 1.5 ? rest.xz : rest.xy;
`;
const varyings = 'varying vec4 vPaintFinish; varying vec2 vGrain;\n';
const textures = `
float fleck(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
vec3 finishDrawing(vec3 ink, float style, float edge, float sky) {
    vec2 p = vGrain;
    float diagonal = p.x * .57 - p.y;
    float tooth = fleck(floor(p * 12.0));
    float glow = smoothstep(.12,.95,tooth);
    if (style == ${styleId('Painted wood')} || style == ${styleId('Carved wood')}) {
        vec2 knot = mod(p + 2.0, vec2(8.0,4.0)) - vec2(4.0,2.0);
        float rings = length(knot * vec2(.56,1.5));
        float grain = p.y + .16*sin(p.x*1.4+p.y) + .07*cos(p.x*2.3);
        if (style == ${styleId('Carved wood')}) {
            // A broad flute follows the grain. Opposite bevels catch light and cast shade.
            float burl = .28*cos(rings*3.5)*(1.-smoothstep(.3,1.6,rings));
            float phase = (grain + burl) * 5.8;
            float cut = smoothstep(-.5,.75,cos(phase));
            float bevel = sin(phase)*cut;
            float relief = 1.11 - .43*cut + .68*bevel;
            return ink*(relief + .075*tooth);
        }
        float lines = sin(mix(rings, grain, smoothstep(.5,1.55,rings))*14.0);
        return ink * (.9 + .21*lines - .31*smoothstep(.8,.99,lines) + .13*tooth)
            * vec3(1.22,.9,.68) + vec3(.047,.016,.004);
    }
    if (style == ${styleId('Plush')}) {
        vec2 nap = p + .095*sin(p.yx*vec2(2.1,2.8));
        float tuft = cos(nap.x*5.3)*sin(nap.y*3.2);
        float curl = sin(nap.y*6.4 - abs(tuft)*2.5);
        float fleece = smoothstep(-.88,.62,curl);
        return ink*(.59+.38*fleece+.13*tooth)+vec3(1.,.78,.92)*(.065+.06*glow+.25*edge+.05*tuft);
    }
    if (style == ${styleId('Ice')}) {
        vec2 sheet = p * .26 + .012*sin(p.yx*vec2(5.,3.));
        vec2 nearest = vec2(5.);
        for (int y=-1; y<=1; y++) {
            for (int x=-1; x<=1; x++) {
                vec2 cell = floor(sheet) + vec2(x,y);
                vec2 seed = cell + .13 + .74 * vec2(fleck(cell),fleck(cell+19.));
                float gap = dot(sheet-seed,sheet-seed);
                nearest = vec2(min(gap,nearest.x), min(nearest.y,max(gap,nearest.x)));
            }
        }
        float frost = 1.-smoothstep(.012,.094,nearest.y-nearest.x);
        return ink*vec3(.65,1.01,1.16) + vec3(.69,.95,1.)*(.05+.73*frost+.1*glow+.22*edge);
    }
    if (style == ${styleId('Clay')}) {
        vec2 dent = fract(p*.89+sin(p.yx*2.)*.12)-.5;
        float matte = 1.-smoothstep(.16,.45,length(dent));
        return ink*vec3(1.15,.78,.62)*(.91+dent.y*matte*1.6+.08*tooth)+vec3(.059,.026,.018);
    }
    if (style == ${styleId('Glass')}) {
        float pane = fract(diagonal*.22+.22*sky);
        float shine = smoothstep(.74,.81,pane)-smoothstep(.89,.92,pane)+step(.97,pane);
        return ink*(.47+.52*pane) + vec3(.81,.98,1.)*(.64*shine+.36*edge+.045);
    }
    if (style == ${styleId('Metal')}) {
        float band = sin(p.y*1.5+.35*p.x+sky*4.);
        float brush = fleck(floor(p*vec2(.65,18.)));
        return mix(ink,vec3(.31),.36)*(.73+.48*band+.18*brush)+vec3(.62*smoothstep(.72,1.,band));
    }
    if (style == ${styleId('Crystal')}) {
        vec2 facet = fract(mat2(.42,-.24,.14,.35)*p);
        float shine = facet.x > facet.y ? facet.y : 1.-facet.y;
        return ink*(.5+.95*shine)+mix(vec3(.18,.035,.27),vec3(.45,.89,1.),shine*shine);
    }
    if (style == ${styleId('Paper')}) {
        float pleat = abs(fract((p.x+.2*p.y)*.33)-.5);
        return ink*(.6+pleat*.9+.13*tooth)+vec3(.14,.105,.07)*(1.-smoothstep(.45,.48,pleat));
    }
    if (style == ${styleId('Jelly')}) {
        vec2 bead = fract(p*.5)-.5;
        float dome = max(0.,1.-dot(bead,bead)*3.);
        float gloss = 1.-smoothstep(.06,.17,length(bead-vec2(-.16,.19)));
        return ink*(.52+.89*dome)+vec3(.96,.64,.83)*(.83*gloss+.18*edge+.07);
    }
    if (style == ${styleId('Magical')}) {
        vec2 star = p*.38;
        vec2 d = abs(fract(star)-.25-.5*fleck(floor(star)));
        float sparkle = 1.-smoothstep(.012,.048,d.x*d.y+dot(d,d)*.19);
        return ink*.66+vec3(.18,.025,.32)*(.7+.45*sin(diagonal))+sparkle*vec3(1.3,1.,.46);
    }
    return ink;
}
`;

// Use the same sun and view-space normals as the voxel lighting. Reflect a
// stylised sky and ground so the effect works offline without a cube capture.
const lightResponse = `
if (vPaintFinish.x >= 0.0) {
    // The placement ghost uses a uniform opacity so invisible paints can be positioned.
    diffuseColor.a = opacity < 1.0 ? opacity : vPaintFinish.x;
    if (diffuseColor.a <= 0.0) discard;
    vec3 ray = reflect(-geometryViewDir, normal);
    float gloss = vPaintFinish.y;
    float edge = pow(1.0 - saturate(dot(geometryViewDir, normal)), 3.0);
    float sky = inverseTransformDirection(ray, viewMatrix).y;
    if (vPaintFinish.w == ${styleId('Polished')}) {
        // A clear coat reflects a narrow strip of sky over the existing pigment.
        float strip = abs(fract((vGrain.x + .54*vGrain.y)*.066 + sky*.38 + ray.x*.22)-.5);
        float glint = 1.-smoothstep(.012,.069,strip);
        float sheen = 1.-smoothstep(.02,.23,strip);
        float exposure = sqrt(max(max(outgoingLight.r,outgoingLight.g),outgoingLight.b));
        outgoingLight = outgoingLight*(.91+.21*sheen) + exposure*(.23*glint+.14*edge);
        gloss = mix(.12,1.,gloss);
    }
    else if (vPaintFinish.w > .5) {
        outgoingLight = finishDrawing(outgoingLight, vPaintFinish.w, edge, sky);
    }
    vec3 horizon = vec3(0.74, 0.87, 0.98);
    vec3 environment = mix(vec3(0.035, 0.095, 0.095), horizon, smoothstep(-0.35, 0.04, sky));
    environment = mix(environment, vec3(0.12, 0.38, 0.72), smoothstep(0.04, 0.85, sky));
    outgoingLight = mix(outgoingLight, environment, vPaintFinish.z * 0.86);
    outgoingLight += gloss * (0.035 + 0.35 * edge);
    #if NUM_DIR_LIGHTS > 0
        float alignment = saturate(dot(ray, directionalLights[0].direction));
        outgoingLight += directionalLights[0].color * gloss * pow(alignment, mix(6.0, 68.0, gloss));
    #endif
}
#include <opaque_fragment>
`;

export function shadePaint(material: MeshLambertMaterial) {
    material.onBeforeCompile = (shader) => {
        shader.vertexShader = 'attribute vec4 paintFinish;\nattribute float paintAxis;\n' + varyings +
            shader.vertexShader.replace('#include <uv_vertex>', coordinates);
        shader.fragmentShader = varyings + textures +
            shader.fragmentShader.replace('#include <opaque_fragment>', lightResponse);
    };
}
