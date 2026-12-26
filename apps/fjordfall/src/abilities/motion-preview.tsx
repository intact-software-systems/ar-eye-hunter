import {
    useCallback,
    useMemo,
    useRef,
    useState
} from 'react';

import { idleInput, type PlayInput } from '../play/solo-play.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import { AbilityDemo } from './ability-demo.ts';
import type { MotionDemo } from './demo-input.ts';
import type { TravelControl } from './travel/travel-design.ts';

interface MotionPreviewProps extends RuleFocus {
    readonly choice: MotionDemo | TravelControl | 'Pick up' | 'Move';
    readonly steerable?: boolean;
    readonly label?: string;
}

export function MotionPreview({ studio, item, choice, label, steerable }: MotionPreviewProps) {
    const { world } = studio.snapshot();
    const { paused, pause, steering, manual, direction, restart, pilot, steer } = useSteering();
    const demo = useMemo(() => new AbilityDemo(world, item, choice), [world, item, choice, restart]);
    const start = useCallback((scene: FjordScene) => {
        let run = demo;
        scene.show(run.world.objects, '', false);
        return (seconds: number) => {
            if (!steering.current && run.complete && seconds) {
                run = new AbilityDemo(world, item, choice);
            }
            const pilot = choice === 'Drive' || choice === 'Fly' ? choice : undefined;
            scene.play(run.advance(seconds, scene.aspect, steering.current), seconds, { pilot });
            if (!seconds) {
                scene.freezePreview();
            }
        };
    }, [demo, world, item, choice]);
    const name = typeof choice === 'string' ? choice : choice.kind;
    return (
        <div className="motion-preview">
            <div className="swim-window">
                <PreviewCanvas
                    label={label ?? name + ' preview'}
                    world={demo.world}
                    start={start}
                    rate={paused ? 0 : 1}
                    quality={studio.graphics.choice}
                />
                {steerable && <strong className="practice-label">Practice only</strong>}
            </div>
            {steerable && (
                <div className="row rehearsal" role="group" aria-label="Try steering">
                    <button aria-pressed={manual} onClick={() => pilot(!manual)}>
                        {manual ? 'Watch demo' : 'Take control'}
                    </button>
                    {manual && (
                        <>
                            {directions(choice).map((name) => (
                                <button
                                    key={name}
                                    aria-pressed={direction === name}
                                    onClick={() => steer(name)}
                                >
                                    {name}
                                </button>
                            ))}
                            <button onClick={() => pilot(true)}>Restart preview</button>
                        </>
                    )}
                </div>
            )}
            <button onClick={() => pause(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
        </div>
    );
}

function useSteering() {
    const [paused, pause] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const steering = useRef<PlayInput | undefined>(undefined);
    const [manual, control] = useState(false);
    const [direction, select] = useState('');
    const [restart, reset] = useState(0);
    function pilot(enabled: boolean) {
        steering.current = enabled ? idleInput : undefined;
        control(enabled);
        select('');
        reset((n) => n + 1);
        if (enabled) {
            pause(false);
        }
    }
    function steer(name: string) {
        select(name);
        steering.current = {
            ...idleInput,
            move: name === 'Stop' ? 0 : 1,
            turn: name === 'Turn left' ? -1 : name === 'Turn right' ? 1 : 0,
            lift: name === 'Climb' ? 1 : name === 'Descend' ? -1 : 0
        };
        pause(false);
    }
    return { paused, pause, steering, manual, direction, restart, pilot, steer };
}

function directions(choice: MotionPreviewProps['choice']) {
    return ['Turn left', 'Forward', 'Turn right', ...choice === 'Fly' ? ['Climb', 'Descend'] : [], 'Stop'];
}
