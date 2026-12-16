import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { reconnectRule, removeRule } from './linked-rules.ts';
import { isAnimationAction } from './rule-actions.ts';

export function Reconnect({ studio, item }: { studio: Studio; item: WorldObject; }) {
    const { world } = studio.snapshot();
    return item.disabledRules?.map(({ rule, missing }) => (
        <fieldset key={rule.id}>
            <legend>{rule.trigger} · Disabled</legend>
            {missing.map((index) => {
                const action = rule.actions[index];
                if (!action) {
                    return null;
                }
                const animated = isAnimationAction(action);
                return (
                    <label key={index}>
                        {action.kind}
                        <select
                            value=""
                            onChange={(event) => {
                                const [target, name] = event.target.value.split('/');
                                if (target) {
                                    studio.update(reconnectRule(item, rule.id, { index, target, name }));
                                }
                            }}
                        >
                            <option value="">Choose object</option>
                            {world.objects.map((object) => (
                                <TargetOptions key={object.id} object={object} animated={animated} />
                            ))}
                        </select>
                    </label>
                );
            })}
            <button onClick={() => studio.update(removeRule(item, rule.id))}>Delete disabled rule</button>
        </fieldset>
    ));
}

function TargetOptions({ object, animated }: { object: WorldObject; animated: boolean; }) {
    if (!animated) {
        return <option value={object.id}>{object.name}</option>;
    }
    return object.parts?.filter((part) => part.clip).map((part) => (
        <option key={part.id} value={object.id + '/' + part.id}>{object.name} · {part.name}</option>
    ));
}
