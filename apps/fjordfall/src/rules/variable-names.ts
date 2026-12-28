import type { WorldObject } from '../world/fjord-world.ts';
import { SELF } from './object-rule.ts';

export function variableNames(target: WorldObject, objects: readonly WorldObject[]) {
    const names = new Set<string>();
    for (const source of objects) {
        for (const rule of source.rules) {
            const check = rule.condition;
            if (source.id === target.id && check && 'amount' in check && 'name' in check) {
                names.add(check.name);
            }
            for (const action of rule.actions) {
                if (action.kind !== 'Set variable' && action.kind !== 'Add to variable') {
                    continue;
                }
                if ((action.target === SELF ? source.id : action.target) === target.id) {
                    names.add(action.name);
                }
            }
        }
    }
    return [...names].sort();
}
