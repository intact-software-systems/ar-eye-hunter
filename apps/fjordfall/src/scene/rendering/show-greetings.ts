import { physicsFor } from '../../play/physics/material-physics.ts';
import {
    meetingFocus,
    meetingTicks,
    reactionAtTick
} from '../companions/companion-reaction.ts';
import type { SceneStage } from './scene-stage.ts';

// A chair or bed sets the resting position. Each reaction moves relative to that seat.
export function showGreetings(stage: SceneStage, tick: number) {
    const { meeting, greeting } = stage;
    const still = stage.reducedMotion.matches;
    if (meeting?.ride && meeting.answer) {
        const flyer = stage.objects.get(meeting.id);
        const walker = stage.objects.get(meeting.answer.id);
        if (flyer?.root.visible && walker?.root.visible) {
            const t = still ? .5 : Math.min(1, Math.max(0, (tick - meeting.start) / meetingTicks));
            const rise = Math.sin(Math.PI * t);
            const mount = Math.min(1, 4 * t, 4 * (1 - t));
            const seat = walker.root.position;
            const bird = flyer.root.position;
            const glide = Math.max(0, Math.min(1, (t - .25) * 2));
            const landing = meeting.ride;
            const x = seat.x + (landing.x - seat.x) * glide;
            const z = seat.z + (landing.z - seat.z) * glide;
            bird.x += (x - bird.x) * mount;
            bird.z += (z - bird.z) * mount;
            bird.y += rise * .65;
            seat.x = x;
            seat.z = z;
            seat.x += (bird.x - seat.x) * mount;
            seat.z += (bird.z - seat.z) * mount;
            seat.y += (bird.y + flyer.bodyHeight - seat.y) * mount + .36 * Math.sin(Math.PI * mount);
        }
        return;
    }
    if ((still && !meeting?.exchange) || (!meeting && !greeting)) {
        return;
    }
    const invited = meeting?.neighbours?.map((friend) => friend.id) ?? [];
    for (const id of new Set([meeting?.id, meeting?.answer?.id, greeting?.id, ...invited])) {
        if (!id) {
            continue;
        }
        const actor = stage.objects.get(id);
        if (!actor?.root.visible) {
            continue;
        }
        const mesh = actor.root;
        const exchange = meeting?.exchange && (id === meeting.id || id === meeting.answer?.id || invited.includes(id));
        const focus = meeting && (exchange || meeting.focus) && meetingFocus(meeting, id, tick);
        if (focus && actor.face) {
            const partner = stage.objects.get(focus);
            if (partner?.root.visible) {
                actor.face.glance(partner.root.position, tick, still);
            }
        }
        const gesture = (meeting &&
            reactionAtTick(meeting, id, { tick, still, weight: exchange ? physicsFor(actor.item).weight : 1 })) ??
            (!exchange && !still && greeting && reactionAtTick(greeting, id, { tick }));
        if (gesture) {
            mesh.position.y += gesture.lift;
            mesh.rotation.y += gesture.turn;
            mesh.rotation.z += gesture.tilt;
            mesh.rotation.x += gesture.nod;
        }
    }
}
