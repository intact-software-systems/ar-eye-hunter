import { Vector3 } from 'three';

import type { SoloFrame } from '../../play/solo-play.ts';
import { firstPersonRadius } from '../camera/camera-fit.ts';
import { meetingTicks } from '../companions/companion-reaction.ts';
import type { SceneStage } from './scene-stage.ts';
import { showGreetings } from './show-greetings.ts';

export function showPlayPoses(stage: SceneStage, frame: SoloFrame, focus: string | undefined) {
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
        mesh.scale.setScalar(entry.item.scale ?? 1);
        mesh.rotation.set(pose.rx, pose.yaw, pose.rz, 'YXZ');
        entry.play({ pose, tick: frame.tick, reduced: stage.reducedMotion.matches, terrain: stage.terrain });
        if (frame.hand?.id === pose.id) {
            const hand = frame.hand;
            const half = Math.tan(stage.camera.fov * Math.PI / 360) * .42;
            const size = .45 * half * Math.min(1, stage.camera.aspect);
            const shrink = size / hand.diameter;
            mesh.scale.multiplyScalar(shrink);
            mesh.position.set(.57 * half * stage.camera.aspect, -.39 * half, -.42).applyQuaternion(
                stage.camera.quaternion
            ).add(stage.camera.position);
            mesh.position.y -= hand.height * shrink / 2;
        }
        if (frame.rolling?.id === pose.id && !stage.reducedMotion.matches) {
            const { angle, direction, radius } = frame.rolling;
            mesh.rotateOnWorldAxis(new Vector3(-Math.cos(direction), 0, Math.sin(direction)), angle);
            mesh.position.y += radius;
            mesh.translateY(-radius);
        }
        if (stage.lighthouse && pose.id === 'lighthouse') {
            stage.lighthouse.play({
                powered: pose.lit,
                tick: frame.tick,
                reduced: stage.reducedMotion.matches,
                level: stage.graphics.level
            });
        }
        entry.face?.look(frame.camera, frame.tick, stage.reducedMotion.matches);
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
    if (frame.landing) {
        const { x, z, bottom, width, height, depth } = frame.landing;
        stage.selection.visible = true;
        stage.selection.box.min.set(x - width / 2, bottom + .01, z - depth / 2);
        stage.selection.box.max.set(x + width / 2, bottom + height, z + depth / 2);
    }
    showCabins(stage, frame.tick);
    showGreetings(stage, frame.tick);
    const selected = focus && stage.objects.get(focus);
    if (selected && selected.root.visible) {
        stage.showSelection(selected, false);
    }
}

function showCabins(stage: SceneStage, tick: number) {
    const { meeting } = stage;
    for (const [id, cabin] of stage.cabins) {
        const owner = stage.objects.get(id);
        if (!owner?.root.visible) {
            continue;
        }
        const guest = meeting?.answer?.id === id ? stage.objects.get(meeting.id) : undefined;
        const visiting = guest?.root.visible && !meeting?.ride && meeting;
        const elapsed = visiting ? tick - visiting.start : 0;
        const weight = visiting && stage.reducedMotion.matches
            ? 1
            : Math.max(0, Math.min(1, elapsed / 24, (meetingTicks - elapsed) / 24));
        cabin.present(owner, guest, weight);
    }
}
