import { hasShellBank, shellBank } from '../../terrain/shell-bank.ts';
import { flightReach } from '../companions/travelling-companion.ts';
import { branchFits, FallenBranch } from '../physics/fallen-branch.ts';
import type { SimulationState } from './simulation-state.ts';

export function exploreShore(session: SimulationState) {
    if (session.shellBank !== undefined) {
        return;
    }
    // Decide once from the saved world, before travelling companions join the display.
    const { terrain, objects, game, access, challenge, previewId, previewMode } = session;
    session.shellBank = !game && !access && !challenge && !previewId && !previewMode &&
        hasShellBank(terrain, objects);
    if (session.shellBank && branchFits(terrain, objects)) {
        session.branch = new FallenBranch();
    }
}

export function shoreFriend(session: SimulationState) {
    const { companion, players, shellBank: exploring } = session;
    if (!exploring || !companion?.travelling || companion.waiting || companion.body.broken) {
        return;
    }
    const player = players.get('solo');
    if (!player || player.spectating || (player.driver?.bottom ?? player.altitude) > 2) {
        return;
    }
    const point = player.driver?.box ?? player.pedestrian;
    const friend = companion.body.box;
    const range = companion.movement === 'Fly'
        ? flightReach(companion.body)
        : companion.body.item.behavior?.spacing ?? 5;
    if (
        Math.hypot(point.x - shellBank.x, point.z - shellBank.z) <= 2.5 &&
        Math.hypot(friend.x - point.x, friend.z - point.z) <= range + 1.5
    ) {
        return companion.source;
    }
}
