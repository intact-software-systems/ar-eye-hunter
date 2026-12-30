import {
    ArrowUpDown,
    Bug,
    Eye,
    Fish,
    Footprints,
    MoveHorizontal,
    RotateCw
} from 'lucide-react';
import {
    useId,
    useLayoutEffect,
    useMemo,
    useRef
} from 'react';

import { AbilityIcon } from '../abilities/ability-icon.tsx';
import {
    gaits,
    type Gait,
    type TravelControl
} from '../abilities/travel/travel-design.ts';
import { suggestSwimmer } from '../drawing/swimmer-design.ts';
import { saveAnimation, wholeCreation } from '../parts/animation/animation-track.ts';
import { createClip } from '../parts/animation/animation.ts';
import { createWorld, type WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { QuickMoves } from './quick-moves/quick-moves.tsx';

export const motions = [
    { name: 'Bob', Icon: ArrowUpDown },
    { name: 'Swing', Icon: MoveHorizontal },
    { name: 'Spin', Icon: RotateCw }
] as const;
export type QuickMotion = typeof motions[number]['name'];

export function motionLimit(item: WorldObject) {
    const previous = item.parts?.find((part) => part.whole);
    const blocked = previous?.hidden || previous?.locked
        ? 'This whole creation motion is hidden or locked.'
        : !previous && item.parts?.length === 32
        ? 'Free a part slot before adding whole creation motion.'
        : undefined;
    return { previous, blocked };
}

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
    readonly face: () => void;
    readonly launch: (kind?: 'Boat' | 'Building') => void;
    readonly recipes: () => void;
    readonly travel: (name: TravelControl | Gait) => void;
    readonly swim: () => void;
    readonly choice?: QuickMotion;
    readonly choose: (name: QuickMotion) => void;
    readonly speed: number;
    readonly changeSpeed: (value: number) => void;
    readonly previewing: boolean;
    readonly paused: boolean;
    readonly toggle: () => void;
    readonly studio: Studio;
    readonly quick: ReturnType<typeof motionPreview> | undefined;
    readonly close: () => void;
}

export function MotionPicker(props: PickerProps) {
    const preview = useId();
    const { item, choice, previewing, paused, toggle, launch, recipes } = props;
    const { swim, travel, choose, studio } = props;
    const swimming = previewing && !choice;
    const suggestion = useMemo(() => swimming && suggestSwimmer(item), [item, swimming]);
    return (
        <div className="motion-controls">
            {!choice && <QuickMoves studio={studio} source={item} />}
            <div className="customise" role="group" aria-label="Customise" aria-describedby={preview}>
                <div>
                    <strong>Customise</strong> <small id={preview}>Preview first</small>
                </div>
                <MotionGrid swimming={swimming} swim={swim} travel={travel} choice={choice} choose={choose} />
                <div className="row life-options">
                    <button onClick={props.face}>
                        <Eye />Face
                    </button>
                    <button data-motion="Choose" onClick={() => launch()}>Launch as…</button>
                    <button onClick={recipes}>More recipes</button>
                </div>
            </div>
            {previewing && <button onClick={toggle}>{paused ? 'Resume preview' : 'Pause preview'}</button>}
            {!choice && <span>{suggestion ? 'That tail looks ready to swim.' : 'Choose how your creation moves.'}
            </span>}
            {!choice && (
                <div className="row life-options">
                    <button data-motion="Boat" onClick={() => launch('Boat')}>Float</button>
                    <button data-motion="Building" onClick={() => launch('Building')}>Stay still</button>
                </div>
            )}
            {choice && <MotionSettings {...props} choice={choice} />}
        </div>
    );
}

function MotionSettings(
    { item, studio, quick, close, choice, speed, changeSpeed }: PickerProps & { readonly choice: QuickMotion; }
) {
    function keep() {
        if (quick && saveAnimation({ studio, item }, { ...quick.motion, clip: { ...quick.motion.clip, speed } })) {
            close();
        }
    }
    const { previous, blocked } = motionLimit(item);
    return (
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
    );
}

interface MotionGridProps extends Pick<PickerProps, 'swim' | 'travel' | 'choice' | 'choose'> {
    readonly swimming: boolean;
}

function MotionGrid({ swim, travel, choice, choose, swimming }: MotionGridProps) {
    return (
        <div className="motion-picker" role="group" aria-label="Motion">
            <button onClick={swim} aria-pressed={swimming}>
                <Fish />Swim
            </button>
            <button data-motion="Fly" onClick={() => travel('Fly')}>
                <AbilityIcon name="Fly" />Fly
            </button>
            <button data-motion="Drive" onClick={() => travel('Drive')}>
                <AbilityIcon name="Drive" />Drive
            </button>
            {gaits.map((name) => (
                <button key={name} data-motion={name} onClick={() => travel(name)}>
                    {name === 'Crawl' ? <Bug /> : <Footprints />}
                    {name}
                </button>
            ))}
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
    );
}

export function useMotionFocus(dialog: React.RefObject<HTMLDialogElement | null>, motion: string | undefined) {
    const previous = useRef<string | undefined>(undefined);
    const scroll = useRef(0);
    useLayoutEffect(() => {
        const panel = dialog.current;
        if (!panel) {
            return;
        }
        panel.scrollTop = !motion && previous.current ? scroll.current : 0;
        if (motion) {
            previous.current = motion;
        }
        else if (previous.current) {
            panel.querySelector<HTMLButtonElement>('[data-motion="' + previous.current + '"]')?.focus();
            previous.current = undefined;
        }
        function remember() {
            scroll.current = dialog.current?.scrollTop ?? 0;
        }
        if (!motion) {
            panel.addEventListener('click', remember, true);
            return () => panel.removeEventListener('click', remember, true);
        }
    }, [dialog, motion]);
}
