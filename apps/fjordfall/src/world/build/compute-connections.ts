import { SELF, type ObjectRule } from '../../rules/object-rule.ts';
import { isAnimationAction } from '../../rules/rule-actions.ts';
import { targetLabel } from '../../rules/rule-sentence.ts';
import { type WorldObject } from '../fjord-world.ts';
import { type StudioView } from '../studio-view.ts';

export interface Connection {
    readonly id: string;
    readonly source: WorldObject;
    readonly target: WorldObject;
    readonly part: string;
    readonly clip: string;
    readonly start: string;
    readonly end: string;
    readonly description: string;
    readonly response: string;
    readonly cargoArrival: boolean;
}

export function computeConnections(view: StudioView): Connection[] {
    const { mode, selected, world, multi, testing, target, pending, partTool } = view;
    const editingPart = partTool && (!partTool.animating || partTool.gesture || partTool.pose);
    if (mode !== 'Build' || !selected || multi || pending || target || testing || editingPart) {
        return [];
    }
    const links: Connection[] = [];
    for (const source of world.objects) {
        for (const rule of source.rules) {
            for (const [index, action] of rule.actions.entries()) {
                if (source.id !== selected && action.target !== selected) {
                    continue;
                }

                const link = connection({ world, source, rule, index });
                if (link) {
                    links.push(link);
                }
            }
        }
    }
    return links;
}

interface ConnectionInput {
    readonly world: StudioView['world'];
    readonly source: WorldObject;
    readonly rule: ObjectRule;
    readonly index: number;
}
function connection({ world, source, rule, index }: ConnectionInput): Connection | undefined {
    const action = rule.actions[index];
    const receiver = action.target === SELF
        ? source
        : world.objects.find((item) => item.id === action.target);
    const part = isAnimationAction(action) ? receiver?.parts?.find((part) => part.id === action.name) : undefined;
    const flash = action.kind === 'Flash lights' && receiver !== source;
    if (!receiver || (!flash && !part?.clip)) {
        return;
    }
    const automaticBelt = source === receiver && rule.trigger === 'Cargo arrives' &&
        action.kind === 'Switch on' && part?.whole && part.clip?.transport?.kind === 'Conveyor';
    const start = automaticBelt ? '' : 'Switch ' + targetLabel(SELF, source, world.objects);
    const effect = part?.clip ? part.name + ' · ' + part.clip.name : 'Flash lights';
    const end = automaticBelt
        ? 'When cargo arrives, start the belt.'
        : targetLabel(action.target, source, world.objects) + ' · ' + effect;
    return {
        id: JSON.stringify([world.id, source.id, rule.id, index]),
        source,
        target: receiver,
        part: part?.id ?? '',
        clip: part?.clip?.name ?? 'Flash',
        start,
        end,
        description: start ? start + ' to ' + end : end,
        cargoArrival: rule.trigger === 'Cargo arrives',
        response: automaticBelt ? receiver.name : rule.trigger + ' · ' + action.kind
    };
}
