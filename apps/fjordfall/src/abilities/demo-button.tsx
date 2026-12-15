import { useCallback, useRef, useState } from 'react';

import type { SoundBank } from '../controls/sound-bank.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import { AbilityDemo } from './ability-demo.ts';
import { abilityLabel, type Ability } from './ability.ts';
import './demo-button.css';

interface DemoProps extends RuleFocus {
    readonly name: Ability;
    readonly audio: SoundBank;
}
export function DemoButton({ studio, item, name, audio }: DemoProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const [demo, show] = useState<AbilityDemo>();
    const [paused, pause] = useState(false);
    const [done, finish] = useState(false);
    const title = abilityLabel(name);
    function play() {
        if (name === 'Play sound') {
            audio.unlock();
        }
        pause(false);
        finish(false);
        show(new AbilityDemo(studio.snapshot().world, item, name));
        if (!dialog.current?.open) {
            dialog.current?.showModal();
        }
    }
    const start = useDemoPlayback(demo, audio, finish);
    return (
        <>
            <button aria-haspopup="dialog" ref={trigger} onClick={play}>Watch demo</button>
            <dialog
                ref={dialog}
                className="ability-demo"
                aria-label={title + ' demo'}
                onClose={() => {
                    show(undefined);
                    trigger.current?.focus();
                }}
            >
                <div className="row">
                    <strong>{title} demo</strong>
                    <button onClick={() => dialog.current?.close()}>Close demo</button>
                </div>
                {demo && (
                    <div className="demo-stage">
                        <PreviewCanvas
                            label={title + ' preview'}
                            world={demo.world}
                            start={start}
                            rate={paused || done ? 0 : 1}
                            quality={studio.graphics.choice}
                        />
                    </div>
                )}
                <small role={done ? 'status' : undefined}>
                    {!done
                        ? 'Shows this ability on its own. Your creation stays unchanged.'
                        : demo?.result
                        ? title + ' worked in the demo.'
                        : 'The demo couldn\'t show this ability. Check the settings and try again.'}
                </small>
                {done
                    ? <button onClick={play}>Replay demo</button>
                    : <button onClick={() => pause(!paused)}>{paused ? 'Resume demo' : 'Pause demo'}</button>}
            </dialog>
        </>
    );
}

function useDemoPlayback(demo: AbilityDemo | undefined, audio: SoundBank, finish: (done: boolean) => void) {
    return useCallback((scene: FjordScene) => {
        const run = demo!;
        scene.show(run.world.objects, '', false);
        return (seconds: number) => {
            const completed = run.complete;
            const frame = run.advance(seconds, scene.aspect);
            for (const sound of frame.sounds) {
                audio.play(sound);
            }
            scene.play(frame, seconds);
            if (!seconds || run.complete) {
                scene.freezePreview();
            }
            if (!completed && run.complete) {
                finish(true);
            }
        };
    }, [demo, audio, finish]);
}
