import { ArrowUpDown, Fish, MoveHorizontal, RotateCw } from 'lucide-react';
import { useMemo } from 'react';
import { suggestSwimmer } from '../drawing/swimmer-design.ts';
import { wholeCreation } from '../parts/animation-track.ts';
import { createClip } from '../parts/animation.ts';
import { createWorld, type WorldObject } from '../world/fjord-world.ts';

const motions = [
    { name: 'Bob', Icon: ArrowUpDown },
    { name: 'Swing', Icon: MoveHorizontal },
    { name: 'Spin', Icon: RotateCw }
] as const;
export type QuickMotion = typeof motions[number]['name'];

export function motionPreview(item: WorldObject, name: QuickMotion) {
    const track = item.parts?.find((part) => part.whole) ?? wholeCreation(item);
    const axis: 'z' | 'y' = name === 'Swing' ? 'z' : 'y';
    const clip = createClip(name, axis, 3);
    const motion = { ...track, axis, travel: 3, ability: 'Automatic' as const, clip };
    const parts = (item.parts ?? []).filter((part) => !part.whole);
    const model = { ...item, parts: [...parts, motion] };
    return { motion, world: { ...createWorld('motion-preview'), objects: [model] } };
}

interface PickerProps {
    readonly item: WorldObject;
    readonly launch: () => void;
    readonly recipes: () => void;
    readonly swim: () => void;
    readonly choice?: QuickMotion;
    readonly choose: (name: QuickMotion) => void;
    readonly speed: number;
    readonly changeSpeed: (value: number) => void;
    readonly paused: boolean;
    readonly toggle: () => void;
    readonly keep: () => void;
}

export function MotionPicker(
    { item, swim, recipes, launch, choice, choose, speed, changeSpeed, keep, paused, toggle }: PickerProps
) {
    const suggestion = useMemo(() => suggestSwimmer(item), [item]);
    const previous = item.parts?.find((part) => part.whole);
    const blocked = previous?.hidden || previous?.locked
        ? 'This whole creation motion is hidden or locked.'
        : !previous && item.parts?.length === 32
        ? 'Free a part slot before adding whole creation motion.'
        : undefined;
    return (
        <div className="motion-controls">
            <div className="motion-picker" role="group" aria-label="Motion">
                <button onClick={swim} aria-pressed={!choice}>
                    <Fish />Swim
                </button>
                {motions.map(({ name, Icon }) => (
                    <button
                        key={name}
                        aria-pressed={choice === name}
                        onClick={() => choose(name)}
                    >
                        <Icon />
                        {name}
                    </button>
                ))}
            </div>
            <div className="row">
                <button onClick={launch}>Launch as…</button>
                <button onClick={recipes}>More recipes</button>
            </div>
            <button onClick={toggle}>{paused ? 'Resume preview' : 'Pause preview'}</button>
            {!choice && <span>{suggestion ? 'That tail looks ready to swim.' : 'Choose how your creation moves.'}
            </span>}
            {choice && (
                <>
                    {choice === 'Bob' && (
                        <small>
                            Your creation rises and falls on its own. To launch players, choose Abilities → Springboard.
                        </small>
                    )}
                    <label>
                        Speed<input
                            aria-label="Motion speed"
                            type="range"
                            min=".25"
                            max="3"
                            step=".25"
                            value={speed}
                            onChange={(e) => changeSpeed(e.target.valueAsNumber)}
                        />
                        {speed}×
                    </label>
                    {blocked && <span role="alert">{blocked}</span>}
                    {previous && !blocked && <small>This replaces {previous.clip?.name} on the whole creation.</small>}
                    <button className="primary" disabled={!!blocked} onClick={keep}>Keep {choice}</button>
                </>
            )}
        </div>
    );
}
