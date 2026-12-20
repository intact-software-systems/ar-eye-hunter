import type { CompanionPersonality } from '../../world/companion-choice.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import {
    beginInspection,
    clearHop,
    greetingStep
} from '../companions/inspection.ts';
import { visibleDistance } from '../visible-distance.ts';
import type { SimulationState } from './simulation-state.ts';

export function canIntroduce(session: SimulationState, id: string, place?: GroundPoint) {
    const { companion, byId, game } = session;
    const resident = byId.get(id);
    if (game || !companion?.travelling || companion.waiting || !resident || resident === companion.body) {
        return false;
    }
    if (place && Math.hypot(resident.box.x - place.x, resident.box.z - place.z) > 1.5) {
        return false;
    }
    const { body } = companion;
    const space = session.space();
    if ([body, resident].some((item) => item.broken || item.heldBy || item.carrier || space.occupied.has(item))) {
        return false;
    }
    // Friends face each other independently of which way the camera is pointing.
    const player = { ...body.box, y: body.elevation + body.bounds.y };
    // visibleDistance measures horizontal reach. Height consumes part of the same five metres.
    const vertical = resident.elevation + resident.bounds.y - player.y;
    const remaining = 5 ** 2 - vertical ** 2;
    if (remaining < 0) {
        return false;
    }
    const range = Math.sqrt(remaining);
    return visibleDistance(resident, { player, range, planes: [], objects: space.objects }) <= range;
}
export function offerLift(session: SimulationState, id: string) {
    const { companion, byId, restingOriginals } = session;
    const peer = byId.get(id);
    if (
        !peer || !companion || companion.movement === 'Swim' || !restingOriginals.has(peer) ||
        peer.routine || !canIntroduce(session, id)
    ) {
        return;
    }
    const origin = peer.box;
    const space = session.space();
    for (const [dx, dz] of [[2, 0], [-2, 0], [0, -2], [0, 2]]) {
        const stop = { ...origin, x: origin.x + dx, z: origin.z + dz };
        if (!clearHop({ actor: peer, flyer: companion.body }, stop, space)) {
            continue;
        }
        peer.inspection = undefined;
        return {
            x: stop.x,
            z: stop.z,
            land: () => {
                if (
                    session.companion !== companion || byId.get(id) !== peer || peer.routine ||
                    peer.box.x !== origin.x || peer.box.z !== origin.z || !canIntroduce(session, id) ||
                    !clearHop({ actor: peer, flyer: companion.body }, stop, session.space())
                ) {
                    return false;
                }
                peer.box = stop;
                return true;
            }
        };
    }
}
interface NeighbourGreeting {
    readonly visitor: CompanionPersonality;
    readonly host: CompanionPersonality;
}

export function greetNeighbour(session: SimulationState, id: string, { visitor, host }: NeighbourGreeting) {
    const { byId, companion, tick } = session;
    const peer = byId.get(id);
    if (
        !peer || !companion || peer.inspection || companion.body.inspection || companion.movement !== 'Ground' ||
        !canIntroduce(session, id)
    ) {
        return;
    }
    const { body } = companion;
    body.inspection = greetingStep(body, peer, { tick, personality: visitor });
    const reply = greetingStep(peer, body, { tick, personality: host });
    if (reply) {
        peer.inspection = { ...reply, home: peer.box };
    }
}
interface InspectionChoice {
    readonly target?: string;
    readonly personality: CompanionPersonality;
    readonly neighbour?: string;
}

export function inspectInvention(session: SimulationState, { target, personality, neighbour }: InspectionChoice) {
    const { companion, byId, tick } = session;
    if (companion?.travelling && companion.movement === 'Ground' && !companion.waiting) {
        const toy = target ? byId.get(target) : undefined;
        for (const peer of session.restingOriginals.keys()) {
            if (toy && peer.item.id === neighbour && !peer.routine) {
                const walk = beginInspection(peer, toy, { tick, personality: 'Curious' });
                if (walk) {
                    peer.inspection = { ...walk, home: peer.box };
                }
            }
            else if (peer.inspection) {
                peer.inspection = { ...peer.inspection, start: tick - 96 };
            }
        }
        companion.body.inspection = toy ? beginInspection(companion.body, toy, { tick, personality }) : undefined;
    }
}
