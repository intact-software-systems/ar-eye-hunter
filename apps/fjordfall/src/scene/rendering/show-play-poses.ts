import type { PlayFrame } from '../../play/solo-play.ts';
import { firstPersonRadius } from '../camera/camera-fit.ts';
import { reactionAtTick } from '../companion-reaction.ts';

import type { SceneStage } from './scene-stage.ts';
export function showPlayPoses(stage: SceneStage, frame: PlayFrame, focus: string | undefined) {
    for (const entry of stage.objects.values()) {
        entry.root.visible = false;
    }
    stage.lamps.reset();
    for (const pose of frame.poses) {
        const entry = stage.objects.get(pose.id);
        if (!entry) {
            continue;
        }
        const mesh = entry.root;
        if (stage.lighthouse && pose.id === 'sunstone' && frame.game?.inventory.includes('Sunstone')) {
            continue;
        }
        mesh.visible = entry.deckHeight !== undefined || pose.id !== frame.occupied ||
            Math.hypot(frame.camera.x - pose.x, frame.camera.z - pose.z) > firstPersonRadius;
        mesh.position.set(pose.x, pose.y, pose.z);
        mesh.rotation.set(pose.rx, pose.yaw, pose.rz, 'YXZ');
        if (!stage.reducedMotion.matches) {
            const gesture = (stage.meeting && reactionAtTick(stage.meeting, pose.id, frame.tick)) ??
                (stage.greeting && reactionAtTick(stage.greeting, pose.id, frame.tick));
            if (gesture) {
                mesh.position.y += gesture.lift;
                mesh.rotation.y += gesture.turn;
                mesh.rotation.z += gesture.tilt;
                mesh.rotation.x += gesture.nod;
            }
        }
        entry.play(pose, frame.tick, stage.reducedMotion.matches);
        if (stage.lighthouse && pose.id === 'lighthouse') {
            stage.lighthouse.play({
                powered: pose.lit,
                tick: frame.tick,
                reduced: stage.reducedMotion.matches,
                level: stage.graphics.level
            });
        }
        entry.face?.look(frame.camera, frame.tick, stage.reducedMotion.matches);
        if (mesh.visible && focus === pose.id) {
            stage.showSelection(entry, false);
        }
        if (pose.id === 'ride' && stage.destination === 'The Enchanted Forest') {
            stage.lamps.lightDrawing(pose, '#ffcb65');
        }
        else if (
            pose.id === 'ride' && stage.destination === 'Dragon Island' && frame.game?.inventory.includes('Ember')
        ) {
            stage.lamps.lightDrawing(pose, '#ff6220');
        }
        else if (pose.lit && !stage.reducedMotion.matches) {
            stage.lamps.lightDrawing(pose, entry.item.light);
        }
    }
}
