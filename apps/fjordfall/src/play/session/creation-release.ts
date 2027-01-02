import { controlsMotion } from '../../abilities/ability.ts';
import type { CompanionMovement } from '../companions/travelling-companion.ts';
import { Participant, step } from '../participant.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import { resolveSpawn } from '../physics/walking-position.ts';
import type { PlayObject } from '../play-object.ts';
import { createShoreView } from '../swimming/swimmer-view.ts';
import { frameArrival } from '../travel/participant-camera.ts';
import { verticalFovDegrees } from '../visibility.ts';
import { moveCompanion } from './move-companion.ts';
import { setCompanion } from './set-companion.ts';
import type { SimulationState } from './simulation-state.ts';

export type VisitDistance = 'view' | 'nearby';

export function startAtCreation(session: SimulationState, { id, aspect = 1, meeting, visit }: {
    id: string;
    aspect?: number;
    visit?: VisitDistance;
    meeting?: { readonly travelling: boolean; readonly movement?: CompanionMovement; readonly withoutWings?: true; };
}) {
    if (meeting && !session.players.size) {
        const home = session.world.objects.find((item) => item.id === id);
        if (!home || !setCompanion(session, { home, ...meeting, here: true, entry: 'meeting' })) {
            return;
        }
    }
    const body = session.byId.get(id);
    if (!body || session.players.size || body.broken) {
        return;
    }
    if (session.bridgeTrial) {
        session.players.set('solo', session.crossing.trialPlayer(body, session.space()));
        return;
    }
    if (body.item.swim && !meeting && !visit) {
        if (!session.access && !session.game && !session.previewId) {
            session.releasedSwimmer = body;
        }
        return;
    }
    const space = session.space();
    const spawn = resolveCreationSpawn({ space, body, aspect, visit });
    const player = new Participant('solo', spawn);
    faceCreation(player, body);
    if (meeting?.travelling) {
        if (meeting.movement === 'Fly') {
            player.pitch = .36;
        }
        else if (meeting.movement !== 'Swim') {
            body.box = { ...body.box, yaw: player.yaw + .24 };
        }
        moveCompanion(session, player, { arrival: true });
        if (meeting.movement === 'Swim' && !session.companion?.waiting) {
            faceCreation(player, body);
        }
    }
    if (visit === 'nearby' || (visit && !space.terrain && body.item.swim)) {
        player.aspect = aspect;
        if (body.item.swim) {
            session.shoreView = createShoreView(body, session.objects);
        }
        else {
            frameArrival(player, space, body);
        }
    }
    else if (body.item.abilities?.enabled.some(controlsMotion) || (session.game && body.item.abilities?.rideable)) {
        player.enter(body, session.space(), session.tick);
    }
    session.players.set('solo', player);
}

interface CreationSpawnInput {
    readonly space: PlaySpace;
    readonly body: PlayObject;
    readonly aspect: number;
    readonly visit: VisitDistance | undefined;
}

function resolveCreationSpawn({ space, body, aspect, visit }: CreationSpawnInput) {
    const { x, z, width, depth } = body.box;
    const radius = Math.hypot(width, depth) / 2;
    if (visit === 'nearby') {
        // Keep the player in reach and let the camera back away to fit the creation.
        const offset = depth / 2 + (aspect > 1 ? 2.6 : 1.6);
        return resolveSpawn(space, {
            x: x + Math.sin(body.box.yaw) * offset,
            z: z + Math.cos(body.box.yaw) * offset
        });
    }
    // Frame a second of swimming without tracking the fish or losing a fast drawing in the distance.
    const drift = visit && body.item.swim ? Math.min(body.item.speed, radius) : 0;
    const fit = (radius + drift) / (Math.max(.25, aspect) * Math.tan(verticalFovDegrees * Math.PI / 360) * .9);
    const distance = Math.max(4, fit + radius, body.bounds.height * 1.4);
    let spawn = resolveSpawn(space, { x, z: z + distance });
    if (Math.hypot(spawn.point.x - x, spawn.point.z - z) < distance - .01) {
        spawn = resolveSpawn(space, { x: x + (x > 0 ? -distance : distance), z });
    }
    return spawn;
}

function faceCreation(player: Participant, body: PlayObject) {
    const eyes = player.eyes;
    const dx = eyes.x - body.box.x, dz = eyes.z - body.box.z;
    player.yaw = Math.atan2(dx, dz);
    player.pitch = Math.atan2(body.elevation + body.bounds.y - eyes.y, Math.hypot(dx, dz));
}

export function watchRelease(session: SimulationState) {
    const body = session.releasedSwimmer;
    if (!body) {
        return;
    }
    const player = session.players.get('solo');
    if (!player || body.broken || player.driver || player.held || player.spectating) {
        session.releasedSwimmer = undefined;
        return;
    }
    faceCreation(player, body);
    if (session.tick * step >= 3) {
        session.releasedSwimmer = undefined;
    }
}
