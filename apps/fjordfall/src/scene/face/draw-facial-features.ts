import { faceStepLimit, type FeaturePosition } from '../../drawing/face/face-details.ts';
import type { FaceDesign } from '../../world/fjord-world.ts';
import type { EffectMarks } from '../world-effect/effect-marks.ts';

interface FeaturePose {
    readonly gaze: number;
    readonly greeting: number;
}

export function drawFacialFeatures(
    marks: EffectMarks,
    design: Pick<FaceDesign, 'style' | 'brows' | 'nose' | 'mouth' | 'positions'>,
    { gaze, greeting }: FeaturePose
) {
    const { style, brows, nose, mouth, positions } = design;
    const rim = style === 'Pair' ? .22 : .5;
    marks.count = 0;
    if (brows) {
        const { x, y } = computeOrigin(rim + .095, positions?.brows);
        const thickness = brows === 'Soft' ? .035 : .065;
        for (const side of [-1, 1]) {
            const height = y + greeting * .07 + side * gaze * .035;
            marks.tilt.z = side * (brows === 'Wild' ? .45 : -.16 + greeting * .14);
            marks.dot(0x39283a, [x + side * .29, height, .06], [.205, thickness, .05]);
            if (brows === 'Wild') {
                marks.tilt.z = side * .9;
                marks.dot(0x39283a, [x + side * .32, height + .045, .06], [.16, .046, .05]);
            }
        }
    }
    if (nose) {
        drawNose(marks, nose, computeOrigin(-rim - .065, positions?.nose));
    }
    if (mouth) {
        drawMouth(marks, mouth, { ...computeOrigin(-rim - .325, positions?.mouth), greeting });
    }
    marks.finish();
    marks.boundingBox = null;
}

function computeOrigin(height: number, steps: FeaturePosition | undefined): FeaturePosition {
    return { x: (steps?.x ?? 0) / faceStepLimit, y: height + (steps?.y ?? 0) / faceStepLimit };
}

function drawNose(marks: EffectMarks, nose: NonNullable<FaceDesign['nose']>, { x, y }: FeaturePosition) {
    for (const side of [-1, 1]) {
        marks.dot(0xff8577, [x + side * .38, y, .035], [.09, .043, .032]);
    }
    if (nose === 'Snout') {
        marks.dot(0xf88b94, [x, y, .12], [.195, .115, .15]);
        for (const side of [-1, 1]) {
            marks.dot(0x843344, [x + side * .073, y, .26], [.03, .049, .015]);
        }
    }
    else if (nose === 'Beak') {
        marks.tilt.x = .25;
        marks.dot(0xffb52e, [x, y, .13], [.175, .093, .205]);
        marks.dot(0xf27719, [x, y - .073, .1], [.132, .06, .142]);
    }
    else {
        marks.dot(0xa33542, [x, y, .067], [.115, .087, .095]);
        marks.dot(0xffdaa5, [x - .032, y + .03, .15], [.034, .018, .012]);
    }
}

interface MouthPose extends FeaturePosition {
    readonly greeting: number;
}

function drawMouth(marks: EffectMarks, mouth: NonNullable<FaceDesign['mouth']>, { x, y, greeting }: MouthPose) {
    const dark = 0x41233d;
    if (mouth === 'Surprise') {
        marks.dot(dark, [x, y, .06], [.115, .15 + greeting * .04, .065]);
        marks.dot(0xff7581, [x, y - .065, .115], [.066, .042, .024]);
        return;
    }
    if (mouth === 'Fangs') {
        marks.dot(dark, [x, y, .055], [.27, .104 + greeting * .036, .05]);
        for (const side of [-1, 1]) {
            marks.tilt.z = -side * .18;
            marks.dot(0xfff8d6, [x + side * .151, y - .038, .115], [.046, .105, .026]);
        }
        return;
    }
    for (const side of [-1, 1]) {
        marks.tilt.z = side * .4;
        marks.dot(dark, [x + side * .116, y, .05], [.156, .045, .044]);
    }
    marks.dot(dark, [x, y - .036, .05], [.16, .043 + greeting * .079, .048]);
    if (greeting > 0) {
        marks.dot(0xf9757b, [x, y - .088, .095], [.078, .045 * greeting, .018]);
    }
}
