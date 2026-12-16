import type { Participant } from '../participant.ts';
import type { PlayObject } from '../play-object.ts';
import type { SimulationState } from '../session/simulation-state.ts';
import { applyAction } from './apply-action.ts';
import { animate } from './part-animation.ts';

export function evaluateRules(session: SimulationState, source: PlayObject, players: readonly Participant[]) {
    for (const player of players) {
        const events = player.events(source);
        if (events.Interact) {
            for (const part of source.item.parts ?? []) {
                if (part.ability === 'Interact' || part.ability === 'Light up') {
                    animate(source, part.id, { play: !source.animations.has(part.id), tick: session.tick });
                }
            }
        }
        if (events.Interact && players.some((other) => other.driver === source)) {
            player.hint(
                source.item.abilities?.rideable
                    ? 'Someone is already riding.'
                    : 'Someone else is driving ' + source.item.name + '.',
                session.tick
            );
            events.Interact = false;
        }
        let on = 0, off = 0;
        let switched = '';
        for (
            const { action, trigger } of session.timeline.actions({
                source,
                player,
                events,
                firstPlayer: player === players[0]
            })
        ) {
            const wasOpen = source.open;
            const previousTeleport = player.teleportUntil;
            const change = applyAction(session, { player, source, action });
            if (change && (events.Interact || trigger === 'Cargo arrives' || trigger === 'Creation arrives')) {
                switched = change.name;
                if (change.running) {
                    on++;
                }
                else {
                    off++;
                }
            }
            session.trial?.performed(action, player, wasOpen, previousTeleport);
        }
        if (on + off) {
            const label = on + off === 1 ? switched : (on + off) + ' parts';
            const state = on && off ? on + ' on, ' + off + ' off' : on ? 'On' : 'Off';
            player.hint(label + ' · ' + state, session.tick);
        }
    }
}
