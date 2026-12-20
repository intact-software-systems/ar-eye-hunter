import { clipAbilities, type ObjectPart } from '../part-selection.ts';
import { createClip } from './animation.ts';
interface MotionFocus {
    readonly animate?: boolean;
    readonly part: ObjectPart;
    readonly save: (next: ObjectPart) => boolean;
}
export function MotionSettings({ part, save }: MotionFocus) {
    if (part.ability === 'Follow turns') {
        return null;
    }
    return (
        <details>
            <summary>Motion and light</summary>
            <PartAbility part={part} save={save} />
            <label>
                Light colour<input
                    type="color"
                    value={part.light}
                    onChange={(event) => save({ ...part, light: event.target.value })}
                />
            </label>
            <label>
                Pivot block<input
                    type="number"
                    min={0}
                    max={65535}
                    value={part.pivot}
                    onChange={(event) => save({ ...part, pivot: event.target.valueAsNumber })}
                />
            </label>
            <small>Choose direction and travel before adding a preset.</small>
            <label>
                Direction<select
                    value={part.axis}
                    onChange={(event) => {
                        const axis = event.target.value;
                        if (axis === 'x' || axis === 'y' || axis === 'z') {
                            save({ ...part, axis });
                        }
                    }}
                >
                    <option>x</option>
                    <option>y</option>
                    <option>z</option>
                </select>
            </label>
            <label>
                Travel in blocks<input
                    type="number"
                    min={-64}
                    max={64}
                    value={part.travel}
                    onChange={(event) => save({ ...part, travel: event.target.valueAsNumber })}
                />
            </label>
        </details>
    );
}

export function PartAbility({ part, save, animate }: MotionFocus) {
    return (
        <label>
            {animate ? 'Start animation' : 'Ability'}
            <select
                value={part.ability}
                onChange={(event) => {
                    const ability = clipAbilities.find((value) => value === event.target.value);
                    if (!ability) {
                        return;
                    }
                    if (ability !== 'Manual' && ability !== 'Light up' && !part.clip) {
                        save({ ...part, ability, clip: createClip('Spin', part.axis, part.travel) });
                    }
                    else {
                        save({ ...part, ability });
                    }
                }}
            >
                {clipAbilities.filter((value) => !part.whole || value !== 'Light up').map((value) => (
                    <option key={value} value={value}>{animate ? starts[value] : value}</option>
                ))}
            </select>
        </label>
    );
}

const starts = {
    Automatic: 'Automatically',
    Interact: 'On interaction',
    Touch: 'On touch',
    Approach: 'On approach (3 m)',
    Manual: 'From a rule',
    'Light up': 'Light up on interaction'
};
