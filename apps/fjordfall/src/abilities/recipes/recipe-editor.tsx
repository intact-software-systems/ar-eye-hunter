import { useMemo, useState } from 'react';

import { MaterialSlider } from '../../materials/picker/material-slider.tsx';
import { PersonalityPicker } from '../../swimming/personality-picker.tsx';
import { RestControls } from '../../swimming/rest-controls.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { MotionPreview } from '../motion-preview.tsx';
import {
    applyRecipe,
    createRecipe,
    recipeNames,
    type MotionRecipe
} from './motion-recipe.ts';
import { RecipeLibrary } from './recipe-library.tsx';
import './recipe-editor.css';

const help: Record<MotionRecipe['kind'], string> = {
    Swim: 'Choose how to swim, then find a place in the water.',
    Fly: 'Take the controls to lift off and land.',
    Vehicle: 'Get in and steer across land.',
    Walk: 'Take steps along a path and back. Edit the stride in Animate.',
    Wander: 'Explore around the starting point.',
    Companion: 'Follow the nearest player and stop a little way behind.',
    'Living plant': 'Sway gently from the base. Edit the keyframes in Animate.',
    Door: 'Interact to raise the door. Interact again to close it.',
    Portal: 'Touch the portal to travel to a creation in this world.',
    'Moving platform': 'Choose Ride to travel along the path, then Step off. Edit the path in Abilities → Move.'
};
interface EditorProps {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly close: () => void;
    readonly swim: (settings: Extract<MotionRecipe, { kind: 'Swim'; }>) => void;
}

interface Fields {
    readonly recipe: MotionRecipe;
    readonly change: (value: MotionRecipe) => void;
}
export function RecipeEditor({ item, studio, close, swim }: EditorProps) {
    const [recipe, change] = useState(() => createRecipe('Vehicle'));
    const [destination, link] = useState('');
    const [trackId] = useState(() => studio.nextId());
    const view = studio.snapshot();
    const world = view.world;
    const result = useMemo(() => applyRecipe({ world, item, recipe, trackId, destination }), [
        world,
        item,
        recipe,
        trackId,
        destination
    ]);
    const destinations = world.objects.filter((other) => other.id !== item.id);
    function keep() {
        if (typeof result === 'string' || studio.selection !== item) {
            return;
        }
        if (recipe.kind === 'Swim') {
            swim(recipe);
        }
        else if (studio.update(result)) {
            close();
        }
    }
    return (
        <div className="recipe-editor">
            {typeof result !== 'string' && recipe.kind !== 'Swim' &&
                <MotionPreview studio={studio} item={result} choice={recipe} />}
            <div className="recipe-fields">
                <RecipePicker recipe={recipe} change={change} />
                <RecipeLibrary
                    current={recipe}
                    apply={(next) => {
                        link('');
                        change(next);
                    }}
                />
                <RecipeFields recipe={recipe} change={change} />
                {recipe.kind === 'Portal' && (
                    <label>
                        Destination<select value={destination} onChange={(e) => link(e.target.value)}>
                            <option value="">Choose a creation</option>
                            {destinations.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}
                        </select>
                    </label>
                )}
                {typeof result === 'string' && (
                    <p role="alert">
                        {recipe.kind === 'Portal' && !destinations.length ? 'Place another creation first.' : result}
                    </p>
                )}
                <button disabled={typeof result === 'string' || view.busy} className="primary" onClick={keep}>
                    {recipe.kind === 'Swim' ? 'Continue to Swim' : 'Keep ' + recipe.kind}
                </button>
            </div>
        </div>
    );
}

function RecipePicker({ recipe, change }: Fields) {
    return (
        <>
            <label>
                Motion recipe<select
                    aria-label="Motion recipe"
                    value={recipe.kind}
                    onChange={(e) => {
                        const name = recipeNames.find((name) => name === e.target.value);
                        if (name) {
                            change(createRecipe(name));
                        }
                    }}
                >
                    {recipeNames.map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            <small>{help[recipe.kind]}</small>
        </>
    );
}

function RecipeFields({ recipe, change }: Fields) {
    return (
        <>
            {'speed' in recipe && (
                <MaterialSlider
                    name="Speed"
                    current={recipe.speed}
                    min={1}
                    max={recipe.kind === 'Swim' ? 8 : 16}
                    step={1}
                    unit=" m/s"
                    onCommit={(speed) => change({ ...recipe, speed })}
                />
            )}
            {'horn' in recipe && (
                <div className="row">
                    <label>
                        Horn<input
                            type="checkbox"
                            checked={recipe.horn}
                            onChange={(e) => change({ ...recipe, horn: e.target.checked })}
                        />
                    </label>
                    <label>
                        Lights<input
                            type="checkbox"
                            checked={recipe.lights}
                            onChange={(e) => change({ ...recipe, lights: e.target.checked })}
                        />
                    </label>
                </div>
            )}

            <RouteFields recipe={recipe} change={change} />
            <SwimFields recipe={recipe} change={change} />
            <EffectFields recipe={recipe} change={change} />
        </>
    );
}

function RouteFields({ recipe, change }: Fields) {
    return (
        <>
            {'distance' in recipe && (
                <MaterialSlider
                    name={recipe.kind === 'Companion'
                        ? 'Following gap'
                        : recipe.kind === 'Wander'
                        ? 'Home range'
                        : 'Travel distance'}
                    current={recipe.distance}
                    min={1}
                    max={16}
                    step={1}
                    unit=" m"
                    onCommit={(distance) => change({ ...recipe, distance })}
                />
            )}
            {'direction' in recipe && (
                <label>
                    Direction<select
                        value={recipe.direction}
                        onChange={(e) => {
                            const direction = e.target.value;
                            if (
                                direction === 'Left' || direction === 'Right' || direction === 'Forward' ||
                                direction === 'Back'
                            ) {
                                change({ ...recipe, direction });
                            }
                        }}
                    >
                        <option>Right</option>
                        <option>Left</option>
                        <option>Forward</option>
                        <option>Back</option>
                    </select>
                </label>
            )}
        </>
    );
}

function EffectFields({ recipe, change }: Fields) {
    return (
        <>
            {recipe.kind === 'Living plant' && (
                <>
                    <MaterialSlider
                        name="Sway"
                        current={recipe.sway}
                        min={1}
                        max={45}
                        step={1}
                        unit="°"
                        onCommit={(sway) => change({ ...recipe, sway })}
                    />
                    <MaterialSlider
                        name="Cycle"
                        current={recipe.duration}
                        min={1}
                        max={8}
                        step={1}
                        unit=" s"
                        onCommit={(duration) => change({ ...recipe, duration })}
                    />
                </>
            )}
            {recipe.kind === 'Door' && (
                <label>
                    Ring a bell<input
                        type="checkbox"
                        checked={recipe.bell}
                        onChange={(e) => change({ ...recipe, bell: e.target.checked })}
                    />
                </label>
            )}
            {recipe.kind === 'Portal' && (
                <label>
                    Solid portal<input
                        type="checkbox"
                        checked={recipe.solid}
                        onChange={(e) => change({ ...recipe, solid: e.target.checked })}
                    />
                </label>
            )}
        </>
    );
}

function SwimFields({ recipe, change }: Fields) {
    return (
        <>
            {recipe.kind === 'Swim' && (
                <>
                    <PersonalityPicker
                        value={recipe.personality}
                        choose={(personality) => change({ ...recipe, personality })}
                    />
                    <RestControls
                        schedule={recipe.schedule}
                        change={(schedule) => {
                            const { schedule: previous, ...settings } = recipe;
                            change(schedule ? { ...settings, schedule } : settings);
                        }}
                    />
                    <label>
                        Stay nearby<input
                            type="checkbox"
                            checked={recipe.nearby}
                            onChange={(e) => change({ ...recipe, nearby: e.target.checked })}
                        />
                    </label>
                    {recipe.nearby && (
                        <MaterialSlider
                            name="Home range"
                            current={recipe.radius}
                            min={1}
                            max={50}
                            step={1}
                            unit=" m"
                            onCommit={(radius) => change({ ...recipe, radius })}
                        />
                    )}
                </>
            )}
        </>
    );
}
