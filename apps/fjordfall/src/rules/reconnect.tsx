import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { reconnectRule, removeRule } from './linked-rules.ts';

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
                const animated = action.kind === 'Start animation' || action.kind === 'Stop animation';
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
            <button onClick={() => studio.update(removeRule(item, rule.id))}>Delete disabled rule</button>
        </fieldset>
    ));
}
