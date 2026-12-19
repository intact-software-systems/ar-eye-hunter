import type { Participant } from '../participant.ts';
import { resolveExit } from '../physics/walking-position.ts';
import type { PlayObject } from '../play-object.ts';
import type { SimulationState } from '../session/simulation-state.ts';

export function performAbility(session: SimulationState, { player, target, kind }: {
    player: Participant;
    target: PlayObject;
    kind: 'Light up' | 'Teleport' | 'Pick up' | 'Bounce';
}) {
    if (kind === 'Light up') {
        target.lit = !target.lit;
        return;
    }
    if (kind === 'Bounce') {
        player.gravity = target.physics.gravity;
        player.impulse = target.item.abilities?.strength ?? 6;
        return;
    }
    if (kind === 'Pick up') {
        if (session.access && !session.access.canCarry(player.id, target.item.id)) {
            player.hint('The host has reserved this creation.', session.tick);
            return;
        }
        if (
            !player.driver && !player.held && !target.broken && !target.heldBy && !target.carrier &&
            ![...session.players.values()].some((p) => p.driver === target)
        ) {
            player.pickUp(target);
        }
        return;
    }
    if (player.teleportUntil <= session.tick) {
        teleport(session, player, target);
    }
}

// Explicit cabin buttons can leave immediately. Contact rules still wait for the cooldown.
export function teleport(session: SimulationState, player: Participant, target: PlayObject) {
    const destination = session.byId.get(target.item.abilities?.destination ?? '');
    if (!destination || player.driver) {
        return;
    }
    const exit = resolveExit(destination, session.space(player));
    if (exit) {
        player.pedestrian = exit.point;
        player.floor = exit.floor;
        player.teleportUntil = session.tick + 60;
        return true;
    }
}
