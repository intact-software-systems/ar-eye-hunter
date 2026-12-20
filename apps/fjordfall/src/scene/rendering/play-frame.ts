import type { PlayFrame, SoloFrame } from '../../play/solo-play.ts';
import { frameEncounter } from '../camera/frame-encounter.ts';
import { reactionTicks } from '../companions/companion-reaction.ts';
import { ShoreLife } from '../landscape/cove/shore-life.ts';
import { hasWindRidge, HighlandWind } from '../landscape/highland-wind.ts';
import { VillageShore } from '../landscape/village-shore.ts';
import { visiblePlayers } from '../player-avatars.ts';

import type { FjordScene } from '../fjord-scene.ts';
import type { SceneStage } from './scene-stage.ts';
import { showPlayPoses } from './show-play-poses.ts';
import { stream } from './stage-terrain.ts';
export function play(
    stage: SceneStage,
    frame: SoloFrame,
    { focus, walker, gesture, activity, pilot, form, framePortal, sandbox }: FjordScene.PlayOptions = {}
) {
    const entering = enterLandscape(stage, frame, sandbox);
    stage.playTime = frame.tick / 60;
    stage.scene.fog = stage.daylight.fog;
    stage.selection.visible = false;
    const reduced = stage.reducedMotion.matches;
    stage.water.play(frame, stage.graphics.level, reduced);
    const { x, y, z, yaw, pitch } = frame.camera;
    stage.camera.position.set(x, y, z);
    stream(stage, frame.camera);
    if (entering && stage.chunks && frame.poses.some((pose) => stage.objects.get(pose.id)?.item.swim)) {
        // Prime the shore and its immediate neighbours before displaying the player.
        for (let i = 0; i < 9; i++) {
            stage.chunks.buildNext();
        }
        stage.level = -1;
    }
    stage.camera.rotation.set(pitch, yaw, frame.camera.roll ?? 0, 'YXZ');
    showPlayPoses(stage, frame, focus);
    if (stage.meeting || framePortal) {
        frameEncounter(stage, framePortal ? focus : undefined);
    }
    showInterest(stage, frame, { walker, focus, gesture });
    const vehicle = frame.occupied ? stage.objects.get(frame.occupied) : undefined;
    stage.avatars.show(visiblePlayers(frame, vehicle?.deckHeight), {
        seconds: stage.playTime,
        aspect: stage.camera.aspect,
        reduced,
        form,
        vehicle,
        pilot,
        activity,
        gesture,
        snow: stage.terrain?.weather === 'Snow',
        outdoors: !!stage.terrain,
        shelter: stage.weather.shelter
    });
    drawPlayEffects(stage, frame);
    stage.playFocus = focus;
    stage.contacts.draw(stage.terrain, stage.objects.values(), stage.camera.position);
    stage.walker = walker;
    stage.lastPlay = frame;
    drawPlay(stage, frame);
}

function drawPlayEffects(stage: SceneStage, frame: PlayFrame) {
    stage.smoke.play(frame.tick, frame.camera, {
        workshop: stage.destination === 'The Forgotten Valley' && frame.poses.some((pose) =>
                pose.id === 'workshop' && pose.lit
            )
            ? stage.objects.get('workshop')
            : undefined,
        terrain: stage.terrain,
        level: stage.graphics.level,
        reduced: stage.reducedMotion.matches
    });
    stage.worldEffect.draw(frame, {
        shore: stage.terrain ? undefined : stage.shore,
        terrain: stage.terrain,
        level: stage.graphics.level,
        reduced: stage.reducedMotion.matches
    });
}

export function drawPlay(stage: SceneStage, frame: PlayFrame) {
    stage.village?.lightWindows(stage.daylight.night, stage.objects, stage.lamps);
    stage.village?.draw({
        seconds: stage.playTime,
        level: stage.graphics.level,
        reduced: stage.reducedMotion.matches,
        night: stage.daylight.night
    });
    stage.wind?.draw(frame, stage.walker, stage.reducedMotion.matches);
    stage.shoreLife?.draw({
        frame,
        objects: stage.objects,
        residents: !!stage.resident,
        reduced: stage.reducedMotion.matches
    });
    stage.resident?.advance(
        frame,
        {
            walker: stage.walker,
            reduced: stage.reducedMotion.matches,
            level: stage.graphics.level,
            night: stage.daylight.night
        },
        stage.objects
    );
    stage.draw();
}

function showInterest(stage: SceneStage, frame: PlayFrame, { walker, focus, gesture }: FjordScene.PlayOptions) {
    const { camera, greeting, objects, renderer } = stage;
    const interest = stage.interest;
    if (!interest) {
        return;
    }
    const canvas = renderer.domElement;
    const previous = interest.description;
    const busy = !walker || !!gesture || !!stage.meeting || stage.nearResident ||
        (!!greeting && frame.tick - greeting.start < reactionTicks) ||
        !!canvas.ownerDocument.querySelector('dialog[open]');
    camera.updateMatrixWorld();
    interest.draw(frame, { objects, camera, scene: stage.scene, focus, reduced: stage.reducedMotion.matches, busy });
    if (interest.description !== previous) {
        if (interest.description) {
            canvas.setAttribute('aria-description', interest.description);
        }
        else {
            canvas.removeAttribute('aria-description');
        }
    }
}

function enterLandscape(stage: SceneStage, frame: SoloFrame, sandbox: FjordScene.PlayOptions['sandbox']) {
    const entering = !stage.playing;
    if (
        (entering || !stage.lastPlay) && !stage.village && stage.terrain?.seed === 174 &&
        stage.terrain.landscape === 'Fjordfall' && (stage.objects.has('market') || stage.objects.has('doorstep'))
    ) {
        stage.village = new VillageShore(stage.terrain);
        stage.scene.add(stage.village);
    }
    stage.playing = true;
    if (sandbox && frame.shellBank && !stage.shoreLife) {
        stage.shoreLife = new ShoreLife();
        stage.scene.add(stage.shoreLife);
    }
    if (
        sandbox && (entering || !stage.lastPlay) && !stage.wind && hasWindRidge(stage.terrain, stage.objects.values())
    ) {
        stage.wind = new HighlandWind();
        stage.scene.add(stage.wind);
    }
    if (entering) {
        stage.markers.show([], stage.objects);
    }
    return entering;
}
