import type { FaceDesign } from '../../world/fjord-world.ts';
import type { EffectMarks } from '../world-effect/effect-marks.ts';

interface FeaturePose {
    readonly gaze: number;
    readonly greeting: number;
}

export function drawFacialFeatures(
    marks: EffectMarks,
    design: Pick<FaceDesign, 'style' | 'brows' | 'nose' | 'mouth'>,
    { gaze, greeting }: FeaturePose
) {
    const { style, brows, nose, mouth } = design;
    const rim = style === 'Pair' ? .22 : .5;
    marks.count = 0;
    if (brows) {
        const thickness = brows === 'Soft' ? .035 : .065;
        for (const side of [-1, 1]) {
            const height = rim + .095 + greeting * .07 + side * gaze * .035;
            marks.tilt.z = side * (brows === 'Wild' ? .45 : -.16 + greeting * .14);
            marks.dot(0x39283a, [side * .29, height, .06], [.205, thickness, .05]);
            if (brows === 'Wild') {
                marks.tilt.z = side * .9;
                marks.dot(0x39283a, [side * .32, height + .045, .06], [.16, .046, .05]);
            }
        }
    }
    if (nose) {
        drawNose(marks, nose, rim + .065);
    }
    if (mouth) {
        drawMouth(marks, mouth, { height: rim + (nose ? .325 : .19), greeting });
    }
    marks.finish();
    marks.boundingBox = null;
}
function drawNose(marks: EffectMarks, nose: NonNullable<FaceDesign['nose']>, height: number) {
    for (const side of [-1, 1]) {
        marks.dot(0xff8577, [side * .38, -height, .035], [.09, .043, .032]);
    }
    if (nose === 'Snout') {
        marks.dot(0xf88b94, [0, -height, .12], [.195, .115, .15]);
        for (const side of [-1, 1]) {
            marks.dot(0x843344, [side * .073, -height, .26], [.03, .049, .015]);
        }
    }
    else if (nose === 'Beak') {
        marks.tilt.x = .25;
        marks.dot(0xffb52e, [0, -height, .13], [.175, .093, .205]);
        marks.dot(0xf27719, [0, -height - .073, .1], [.132, .06, .142]);
    }
    else {
        marks.dot(0xa33542, [0, -height, .067], [.115, .087, .095]);
        marks.dot(0xffdaa5, [-.032, -height + .03, .15], [.034, .018, .012]);
    }
}

interface MouthPose {
    readonly height: number;
    readonly greeting: number;
}

function drawMouth(marks: EffectMarks, mouth: NonNullable<FaceDesign['mouth']>, { height, greeting }: MouthPose) {
    const dark = 0x41233d;
    if (mouth === 'Surprise') {
        marks.dot(dark, [0, -height, .06], [.115, .15 + greeting * .04, .065]);
        marks.dot(0xff7581, [0, -height - .065, .115], [.066, .042, .024]);
        return;
    }
    if (mouth === 'Fangs') {
        marks.dot(dark, [0, -height, .055], [.27, .104 + greeting * .036, .05]);
        for (const side of [-1, 1]) {
            marks.tilt.z = -side * .18;
            marks.dot(0xfff8d6, [side * .151, -height - .038, .115], [.046, .105, .026]);
        }
        return;
    }
    for (const side of [-1, 1]) {
        marks.tilt.z = side * .4;
        marks.dot(dark, [side * .116, -height, .05], [.156, .045, .044]);
    }
    marks.dot(dark, [0, -height - .036, .05], [.16, .043 + greeting * .079, .048]);
    if (greeting > 0) {
        marks.dot(0xf9757b, [0, -height - .088, .095], [.078, .045 * greeting, .018]);
    }
}
