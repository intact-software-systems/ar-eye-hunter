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
float axis = mod(paintAxis, 3.);
vec2 grain = axis < .5 ? rest.zy : axis < 1.5 ? rest.xz : rest.xy;
// Rotate in rest space around a common origin, so the pattern crosses ink and block seams.
vGrain = paintAxis < 3. ? grain : paintAxis < 6. ? -grain
    : paintAxis < 9. ? vec2(grain.y, -grain.x) : vec2(-grain.y, grain.x);
`;
// Finish and style are constant per face. Interpolating the style ID can miss exact matches between vertices.
const varyings = 'flat varying vec4 vPaintFinish; varying vec2 vGrain;\n';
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
    if (style == ${styleId('Scales')}) {
        // Stagger the overlapping rows. The rim belongs to the scale above it.
        vec2 row = p / vec2(3.6, 2.25);
        float seam = 1.;
        float lip = 0.;
        for (int i = 0; i < 2; i++) {
            float band = floor(row.y) + float(i);
            float x = fract(row.x + band*.5) - .5;
            float arc = band + .88*x*x - row.y;
            seam = min(seam,abs(arc));
            lip = max(lip,1.-smoothstep(.02,.1,abs(arc+.13)));
        }
        float shine = .18*lip + .09*edge;
        return ink*(.48+.55*smoothstep(.025,.095,seam)+.3*lip)+vec3(.6,.98,1.)*shine;
    }
    if (style == ${styleId('Fur')}) {
        float flow = p.x + .27*sin(p.y*1.1+p.x*.63);
        vec2 strand = vec2(flow*5.,p.y*.45);
        strand.y += fleck(vec2(floor(strand.x),2.));
        float hair = fleck(floor(strand));
        float tip = smoothstep(.15,.96,fract(strand.y));
        return ink*(.57+.64*hair+.16*tooth)+vec3(1.,.83,.64)*(.18*tip*hair+.17*edge);
    }
    if (style == ${styleId('Feathers')}) {
        vec2 quill = vec2(fract((p.x+.22*p.y)*.27)-.5,p.y);
        float shaft = 1.-smoothstep(.012,.052,abs(quill.x));
        float vane = sin(quill.y*5.4-abs(quill.x)*11.);
        float shade = .86+.21*vane+.35*quill.x-.28*smoothstep(.34,.48,abs(quill.x));
        return ink*shade + vec3(.9,.86,.61)*(.37*shaft+.09*edge);
    }
    if (style == ${styleId('Flowers')}) {
        vec2 bed = p*.19;
        bed.x += .5*floor(bed.y);
        vec2 d = fract(bed)-.5;
        float radius = length(d);
        float petals = .29+.082*cos(5.*atan(d.y,d.x+.0001));
        vec3 flower = mix(ink,vec3(1.,.64,.79),1.-smoothstep(petals-.035,petals,radius));
        return mix(flower,vec3(1.,.52,.028),1.-smoothstep(.075,.115,radius));
    }
    if (style == ${styleId('Plates')}) {
        vec2 plate = abs(fract(p*.2)-.5);
        float rim = max(plate.x,plate.y);
        float bolt = 1.-smoothstep(.036,.073,length(plate-.345));
        float sheen = .26*smoothstep(.32,.44,rim)+.18*sin(diagonal+sky*4.);
        return mix(ink,vec3(.32),.22)*(.92+sheen-.69*smoothstep(.43,.485,rim))+vec3(.52*bolt);
    }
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
    if (style == ${styleId('Magical')} || style == ${styleId('Stardust')}) {
        bool subtle = style == ${styleId('Stardust')};
        vec2 star = p*(subtle ? .13 : .38);
        vec2 d = abs(fract(star)-.25-.5*fleck(floor(star)));
        float radius = d.x*d.y+dot(d,d)*.19;
        if (subtle) return ink+vec3(.46,.35,.17)*(1.-smoothstep(.001,.006,radius));
        float sparkle = 1.-smoothstep(.012,.048,radius);
        return ink*.66+vec3(.18,.025,.32)*(.7+.45*sin(diagonal))+sparkle*vec3(1.3,1.,.46);
    }
    return ink;
}
`;

function addContour(shader: { vertexShader: string; fragmentShader: string; }) {
    shader.vertexShader = 'attribute float paintEdge;\nvarying float vPaintEdge;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaintEdge = paintEdge;');
    shader.fragmentShader = 'varying float vPaintEdge;\n' + shader.fragmentShader;
}

// Catch skylight along the silhouette. Leave the painted face, glass, water,
// placement ghosts and highlighted selections to their own lighting.
const edgeLight = `
if (diffuseColor.a >= .999 && dot(totalEmissiveRadiance, totalEmissiveRadiance) == 0.) {
    float rim = smoothstep(.35, 1., vPaintEdge);
    // Dark outlines already separate the drawing from the ground. Keep navy and charcoal dark.
    float pigment = dot(diffuseColor.rgb, vec3(.2126, .7152, .0722));
    outgoingLight += vec3(.18, .175, .25) * rim * smoothstep(.055, .24, pigment);
}
`;

export function shadePlainPaint(material: MeshLambertMaterial) {
    material.onBeforeCompile = (shader) => {
        addContour(shader);
        shader.fragmentShader = shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            edgeLight + '#include <opaque_fragment>'
        );
    };
}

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
else {
    ${edgeLight}
}
#include <opaque_fragment>
`;

export function shadePaint(material: MeshLambertMaterial) {
    material.onBeforeCompile = (shader) => {
        addContour(shader);
        shader.vertexShader = 'attribute vec4 paintFinish;\nattribute float paintAxis;\n' + varyings +
            shader.vertexShader.replace('#include <uv_vertex>', coordinates);
        shader.fragmentShader = varyings + textures +
            shader.fragmentShader.replace('#include <opaque_fragment>', lightResponse);
    };
}
