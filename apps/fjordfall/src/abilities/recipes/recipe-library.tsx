import { PresetLibrary } from '../../library/preset-library.tsx';
import type { MotionRecipe } from './motion-recipe.ts';
import { isRecipeFile, readRecipeFile, type RecipeFile } from './recipe-file.ts';
interface RecipeProps {
    readonly current?: MotionRecipe;
    readonly apply?: (recipe: MotionRecipe) => void;
}
function details(value: MotionRecipe) {
    switch (value.kind) {
        case 'Vehicle':
        case 'Fly':
            return [value.horn ? 'Horn' : 'No horn', value.lights ? 'Lights' : 'No lights'];
        case 'Living plant':
            return [value.sway + '°', value.duration + ' s'];
        case 'Portal':
            return [value.solid ? 'Solid' : 'Walk through', 'Choose a new destination'];
        case 'Door':
            return [value.bell ? 'With bell' : 'No bell'];
        case 'Companion':
        case 'Wander':
            return [value.distance + ' m'];
        case 'Walk':
        case 'Moving platform':
            return [value.direction, value.distance + ' m'];
        case 'Swim':
            return [
                value.personality,
                value.nearby ? 'Within ' + value.radius + ' m' : 'Free swim',
                ...(value.schedule
                    ? ['Swim ' + value.schedule.activeSeconds + ' s', 'Rest ' + value.schedule.restSeconds + ' s']
                    : [])
            ];
    }
}
export function RecipeLibrary({ current, apply }: RecipeProps) {
    return (
        <PresetLibrary<RecipeFile>
            collection="recipes"
            validate={isRecipeFile}
            readFile={readRecipeFile}
            create={current ? (name) => ({ format: 'fjordfall-recipe-v1', name, recipe: current }) : undefined}
            apply={apply ? (file) => apply(file.recipe) : undefined}
            describe={({ recipe }) => (
                <small>
                    {[recipe.kind, ...('speed' in recipe ? [recipe.speed + ' m/s'] : []), ...details(recipe)].join(
                        ' · '
                    )}
                </small>
            )}
        />
    );
}
