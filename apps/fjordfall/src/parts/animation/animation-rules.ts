import { SELF, type ObjectRule } from '../../rules/object-rule.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

export function animationRules(item: WorldObject) {
    const rules: ObjectRule[] = [];
    for (const part of item.parts ?? []) {
        if (part.ability !== 'Touch' && part.ability !== 'Approach') {
            continue;
        }
        rules.push({
            id: 'motion-' + part.id,
            ...(part.ability === 'Touch' ? { trigger: 'Touch begins' } : { trigger: 'Proximity', radius: 3 }),
            actions: [{ kind: 'Start animation', target: SELF, name: part.id }]
        });
    }
    return rules;
}
