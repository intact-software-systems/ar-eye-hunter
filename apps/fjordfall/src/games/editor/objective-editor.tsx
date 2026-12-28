import './objective-editor.css';
import type { WorldObject } from '../../world/fjord-world.ts';
import {
    ingredientChoices,
    objectives,
    type Objective
} from '../game-definition.ts';

interface Props {
    readonly item: WorldObject;
    readonly objects: readonly WorldObject[];
    readonly goals: readonly Objective[];
    readonly quest: boolean;
    readonly update: (next: readonly Objective[]) => void;
}

function useObjective({ item, objects, goals, quest, update }: Props) {
    const goal = goals.find((entry) => entry.object === item.id);
    const available = ingredientChoices(objects, goals, item.id);
    function save(next: Objective) {
        update(goal ? goals.map((entry) => entry === goal ? next : entry) : [...goals, next]);
    }
    function choose(value: string) {
        const kind = objectives.find((entry) => entry === value);
        if (!kind) {
            update(goals.filter((entry) => entry !== goal));
            return;
        }
        const fields = {
            ...(goal?.dialogue ? { dialogue: goal.dialogue } : {}),
            object: item.id,
            points: goal?.points ?? 10,
            item: goal?.item ?? ''
        };
        if (kind === 'Craft') {
            if (available.length >= 2) {
                save({ ...fields, kind, ingredients: [available[0], available[1]] });
            }
            return;
        }
        save({ ...fields, kind });
    }
    return { item, goal, choose, available, quest, save };
}

export function ObjectiveEditor(props: Props) {
    const model = useObjective(props);
    const { item, goal, choose, available, quest, save } = model;
    return (
        <fieldset className="game-objective">
            <legend>{item.name}</legend>
            <select
                aria-label={item.name + ' objective'}
                value={goal?.kind ?? ''}
                onChange={(e) => choose(e.target.value)}
            >
                <option value="">No objective</option>
                {objectives.map((kind) => {
                    const locked = kind === 'Craft' && available.length < 2 && goal?.kind !== 'Craft';
                    return (
                        <option
                            key={kind}
                            value={kind}
                            disabled={locked || (quest && (kind === 'Build' || kind === 'Switch'))}
                        >
                            {locked ? 'Craft (add two supplies first)' : kind}
                        </option>
                    );
                })}
            </select>
            {goal && (
                <>
                    <label>
                        Points<input
                            type="number"
                            value={goal.points}
                            onChange={(e) => save({ ...goal, points: Number(e.target.value) })}
                        />
                    </label>
                    <label>
                        {goal.kind === 'Craft' ? 'Crafted item' : 'Item'}
                        <input
                            maxLength={48}
                            value={goal.item}
                            onChange={(e) => save({ ...goal, item: e.target.value })}
                        />
                    </label>
                </>
            )}
            <CraftIngredients {...model} />
        </fieldset>
    );
}
function CraftIngredients({ goal, available, save, item }: ReturnType<typeof useObjective>) {
    return (
        <>
            {goal?.kind === 'Craft' && (
                <>
                    {goal.ingredients.map((ingredient, index) => {
                        const missing = !available.includes(ingredient);
                        const other = goal.ingredients[1 - index];
                        return (
                            <label key={index}>
                                {index === 0 ? 'First ingredient' : 'Second ingredient'}
                                <select
                                    value={ingredient}
                                    onChange={(event) => {
                                        const next = event.target.value;
                                        save({ ...goal, ingredients: index === 0 ? [next, other] : [other, next] });
                                    }}
                                >
                                    {missing && <option value={ingredient}>{ingredient}</option>}
                                    {available.map((name) => (
                                        <option key={name} value={name} disabled={name === other}>{name}</option>
                                    ))}
                                </select>
                                {missing && (
                                    <span role="alert">
                                        Add a source for {ingredient} or choose a different ingredient.
                                    </span>
                                )}
                            </label>
                        );
                    })}
                    <p>{goal.ingredients.join(' + ')} → {goal.item || item.name}</p>
                    <p>Touch this creation with both ingredients to trade them for the crafted item.</p>
                </>
            )}
        </>
    );
}
