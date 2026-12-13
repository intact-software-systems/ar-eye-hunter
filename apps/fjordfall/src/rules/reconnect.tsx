import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
export function Reconnect({ studio, item }: { studio: Studio; item: WorldObject; }) {
    const { world } = studio.snapshot();
    const { disabledRules = [], ...active } = item;
    function choose(position: number, index: number, target: string, name: string) {
        const { rule, missing } = disabledRules[position];
        const actions = rule.actions.map((action, i) => {
            if (i !== index) {
                return action;
            }
            if (action.kind === 'Start animation' || action.kind === 'Stop animation') {
                return { ...action, target, name };
            }
            return { ...action, target };
        });
        const remaining = missing.filter((i) => i !== index);
        const updated = { ...rule, actions };
        const paused = disabledRules.filter((_, i) => i !== position);
        if (remaining.length) {
            paused.push({ rule: updated, missing: remaining });
        }
        const rules = remaining.length ? item.rules : [...item.rules, updated];
        studio.update({ ...active, rules, ...(paused.length ? { disabledRules: paused } : {}) });
    }
    return disabledRules.map(({ rule, missing }, position) => (
        <fieldset key={rule.id}>
            <legend>{rule.trigger} · Disabled</legend>
            {missing.map((index) => {
                const action = rule.actions[index];
                if (!action) {
                    return null;
                }
                const animated = action.kind === 'Start animation' || action.kind === 'Stop animation';
                return (
                    <label key={index}>
                        {action.kind}
                        <select
                            value=""
                            onChange={(event) => {
                                const [target, name] = event.target.value.split('/');
                                if (target) {
                                    choose(position, index, target, name);
                                }
                            }}
                        >
                            <option value="">Choose object</option>
                            {world.objects.map((object) =>
                                animated
                                    ? object.parts?.filter((p) => p.clip).map((p) => (
                                        <option key={object.id + '/' + p.id} value={object.id + '/' + p.id}>
                                            {object.name} · {p.name}
                                        </option>
                                    ))
                                    : <option key={object.id} value={object.id}>{object.name}</option>
                            )}
                        </select>
                    </label>
                );
            })}
        </fieldset>
    ));
}
