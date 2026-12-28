import { SELF, type RuleTrigger } from '../../rules/object-rule.ts';
import { isAnimationAction, type RuleAction } from '../../rules/rule-actions.ts';
import type { Participant } from '../participant.ts';
import { blocksTransition } from '../physics/play-space.ts';
import type { PlayObject } from '../play-object.ts';
import type { SimulationState } from '../session/simulation-state.ts';
import { controlAnimation } from './part-animation.ts';
import { performAbility } from './perform-ability.ts';

interface ActionEvent {
    readonly player: Participant;
    readonly source: PlayObject;
    readonly action: RuleAction;
    readonly trigger?: RuleTrigger['trigger'];
}

export function applyAction(session: SimulationState, { player, source, action, trigger }: ActionEvent) {
    const target = action.target === SELF ? source : session.byId.get(action.target);
    if (!target) {
        return;
    }
    if (isAnimationAction(action)) {
        return controlAnimation(target, action, session.tick);
    }
    switch (action.kind) {
        case 'Drive':
            if (session.access && !session.access.canDrive(player.id, target.item.id)) {
                player.hint('The host has reserved this creation.', session.tick);
                break;
            }
            player.enter(target, session.space(player), session.tick);
            break;
        case 'Pick up':
        case 'Bounce':
        case 'Teleport':
        case 'Light up':
            performAbility(session, { player, target, kind: action.kind });
            break;
        case 'Give item':
            player.inventory.add(action.name);
            break;
        case 'Join team':
            player.team = action.name;
            break;
        case 'Set state':
            session.timeline.setState(target, action.name);
            break;
        case 'Set variable':
        case 'Add to variable':
            session.timeline.writeVariable(target, action);
            break;
        case 'Add count':
            session.timeline.addCount(target, action.amount);
            break;
        case 'Open':
        case 'Close':
        case 'Toggle open':
            changeGate(session, {
                player,
                target,
                open: action.kind === 'Toggle open' ? !target.open : action.kind === 'Open'
            });
            break;
        case 'Play sound':
            session.cues.push(action.sound);
            if (!session.access) {
                session.challenge?.hear?.(target, action.sound, trigger);
                session.village?.music.hear(target, action.sound, trigger);
            }
            break;
        case 'Flash lights':
            if (session.tick - target.flashTick >= 60) {
                target.flashTick = session.tick;
            }
    }
}
function changeGate(
    session: SimulationState,
    { player, target, open }: { player: Participant; target: PlayObject; open: boolean; }
) {
    if (target.open === open || target.settling || session.pulley.holds(target)) {
        return;
    }
    const space = session.space();
    if (space.occupied.has(target) || target.grip || target.carrier?.load === target) {
        return;
    }
    if (blocksTransition(target, space, open)) {
        player.hint(
            'Move clear of ' + target.item.name + ' to ' + (target.open ? 'close' : 'open') + ' it.',
            session.tick
        );
        return;
    }
    target.open = open;
}
