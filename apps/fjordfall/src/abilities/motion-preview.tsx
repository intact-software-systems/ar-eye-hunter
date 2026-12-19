import {
    useCallback,
    useMemo,
    useState
} from 'react';

import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import { AbilityDemo, type MotionDemo } from './ability-demo.ts';
import type { TravelControl } from './travel-design.ts';

interface MotionPreviewProps extends RuleFocus {
    readonly choice: MotionDemo | TravelControl | 'Pick up' | 'Move';
    readonly label?: string;
}

export function MotionPreview({ studio, item, choice, label }: MotionPreviewProps) {
    const { world } = studio.snapshot();
    const [paused, pause] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const demo = useMemo(() => new AbilityDemo(world, item, choice), [world, item, choice]);
    const start = useCallback((scene: FjordScene) => {
        let run = demo;
        scene.show(run.world.objects, '', false);
        return (seconds: number) => {
            if (run.complete && seconds) {
                run = new AbilityDemo(world, item, choice);
            }
            const pilot = choice === 'Drive' || choice === 'Fly' ? choice : undefined;
            scene.play(run.advance(seconds, scene.aspect), seconds, { pilot });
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
            </div>
            <button onClick={() => pause(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
        </div>
    );
}
