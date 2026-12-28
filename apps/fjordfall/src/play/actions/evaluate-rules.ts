import type { Participant } from '../participant.ts';
import type { PlayObject } from '../play-object.ts';
import type { SimulationState } from '../session/simulation-state.ts';
import { applyAction } from './apply-action.ts';
import { animate } from './part-animation.ts';

export function evaluateRules(session: SimulationState, source: PlayObject, players: readonly Participant[]) {
    for (const player of players) {
        const events = player.events(source);
        if (events.Interact) {
            events.Interact = interact(source, session.tick, { player, players });
        }

        let on = 0;
        let off = 0;
        let first = '';
        let last = '';
        const event = { source, player, events, firstPlayer: player === players[0] };
        for (const { action, trigger } of session.timeline.actions(event)) {
            const wasOpen = source.open;
            const previousTeleport = player.teleportUntil;
            const change = applyAction(session, { player, source, action, trigger });
            if (change && trigger === 'Cargo arrives') {
                session.machineTrial?.switchPart(source, change.target, change.running);
            }

            if (trigger === 'Interact' && action.kind === 'Flash lights') {
                const recipient = session.byId.get(action.target);
                if (recipient && recipient !== source && recipient.flashTick === session.tick) {
                    player.hint('Signal sent to ' + recipient.item.name, session.tick);
                }
            }
            const showSwitch = events.Interact || trigger === 'Cargo arrives' || trigger === 'Creation arrives';
            if (change && showSwitch && action.kind !== 'Start animation') {
                last = change.target.item.name;
                first ||= last;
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
            const label = switchLabel(on + off, first, last);
            const state = on && off ? on + ' on, ' + off + ' off' : on ? 'On' : 'Off';
            player.hint(label + ' · ' + state, session.tick);
        }
    }
    session.machineTrial?.endPulse(source);
}

function switchLabel(count: number, first: string, last: string) {
    if (count === 1) {
        return last;
    }
    // Name short pairs so players can see which other drawing responded.
    return count === 2 && first !== last && first.length + last.length <= 28
        ? first + ' + ' + last
        : count + ' parts';
}

function interact(
    source: PlayObject,
    tick: number,
    { player, players }: { player: Participant; players: readonly Participant[]; }
) {
    for (const part of source.item.parts ?? []) {
        if (part.ability === 'Interact' || part.ability === 'Light up') {
            animate(source, part.id, { play: !source.animations.has(part.id), tick });
        }
    }

    if (!players.some((other) => other.driver === source)) {
        return true;
    }
    player.hint(
        source.item.abilities?.rideable
            ? 'Someone is already riding.'
            : 'Someone else is driving ' + source.item.name + '.',
        tick
    );
    return false;
}
