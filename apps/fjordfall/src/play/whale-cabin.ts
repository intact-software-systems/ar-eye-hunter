import type { GroundPoint } from '../world/fjord-world.ts';
import { teleport } from './actions/perform-ability.ts';
import type { SimulationState } from './session/simulation-state.ts';

function insideCabin({ x, z }: GroundPoint) {
    return x > -12 && x < -5 && z > -1 && z < 8;
}

function cabinRoute(session: SimulationState) {
    const player = session.players.get('solo');
    if (
        !player || player.driver || player.spectating || player.held || session.flight ||
        session.game || session.access || session.world.terrain?.landscape !== 'Archipelago'
    ) {
        return;
    }
    const whale = session.byId.get('whale');
    const helm = session.byId.get('helm');
    const exit = session.byId.get('exit');
    const engine = session.byId.get('heart');
    const dock = session.byId.get('dock');
    if (
        !whale || !helm || !exit || !engine || !dock ||
        !insideCabin(engine.box) || !insideCabin(exit.box) || !insideCabin(helm.box) ||
        dock.box.x !== -3.5 || dock.box.z !== 9.5 ||
        !whale.item.abilities?.enabled.includes('Drive') ||
        !whale.item.abilities.enabled.includes('Teleport') || whale.item.abilities.destination !== engine.item.id ||
        !helm.item.abilities?.enabled.includes('Teleport') || helm.item.abilities.destination !== whale.item.id ||
        !exit.item.abilities?.enabled.includes('Teleport') || exit.item.abilities.destination !== dock.item.id
    ) {
        return;
    }
    if (insideCabin(player.pedestrian) && player.floor < 4) {
        return { place: 'cabin' as const, player, target: exit, helm, exit };
    }
    if (player.promptTarget === whale) {
        return { place: 'dock' as const, player, target: whale, helm, exit };
    }
}

export function whaleCabin(session: SimulationState) {
    const place = cabinRoute(session)?.place;
    if (!place) {
        return;
    }
    function use() {
        const route = cabinRoute(session);
        if (!route || route.place !== place) {
            return;
        }
        const { player, target, helm, exit } = route;
        if (!teleport(session, player, target)) {
            player.hint('Make room at the landing first.', session.tick);
            return;
        }
        if (place === 'dock') {
            const x = (helm.box.x + exit.box.x) / 2;
            const z = (helm.box.z + exit.box.z) / 2;
            player.yaw = Math.atan2(player.pedestrian.x - x, player.pedestrian.z - z);
            player.pitch = -.13;
        }
        else {
            player.yaw = 0;
            player.pitch = -.2;
        }
    }
    return { place, use };
}
