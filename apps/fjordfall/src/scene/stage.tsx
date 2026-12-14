import { useEffect, useState } from 'react';
import type { ReturnToPlay } from '../controls/return-to-play.ts';
import { MotionSurface } from './motion-surface.tsx';

import { bindBuildGestures } from '../controls/bind-build-gestures.ts';
import { CreationActions } from '../controls/creation-actions.tsx';
import { PlaySession } from '../controls/play-session.tsx';
import { PlayControls } from '../controls/session-bar.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { useStageScene } from './use-stage-scene.ts';
import { ViewTools } from './view-tools.tsx';

interface StageProps {
    readonly returnToPlay?: ReturnToPlay;
    readonly backHome?: () => void;
    readonly studio: Studio;
    readonly view: StudioView;
    readonly audio: SoundBank;
}
export function Stage({ studio, view, audio, backHome, returnToPlay }: StageProps) {
    const { canvas, scene, issue, generation, retry, overlay, from, to, draft, world } = useStageScene(studio, view);
    const { mode } = view;
    const tool = view.partTool;
    const editable = mode === 'Build' || mode === 'Create';
    const [actions, setActions] = useState('');
    useEffect(() => {
        setActions('');
        if (scene && editable) {
            return bindBuildGestures({ canvas: canvas.current!, scene, studio, actions: setActions });
        }
    }, [scene, mode, studio, canvas, editable]);

    return (
        <div className="stage">
            {mode !== 'Play' && !draft && world.terrain && world.terrain.weather !== 'Clear' && (
                <div className={'weather ' + world.terrain.weather} />
            )}
            <canvas
                key={generation}
                ref={canvas}
                aria-label={draft ? 'Creation workshop' : 'Fjordfall landscape'}
                tabIndex={editable ? 0 : undefined}
                aria-keyshortcuts={editable ? 'Shift+F10' : undefined}
            />
            {editable && scene && actions && from?.id === actions && (
                <CreationActions
                    scene={scene}
                    studio={studio}
                    item={from}
                    dismiss={() => setActions('')}
                />
            )}
            {from && to && (
                <svg className="target-link" ref={overlay} aria-label={from.name + ' to ' + to.name}>
                    <line stroke="#60edc3" strokeWidth="3" strokeDasharray="6 5" />
                    <text>{from.name}</text>
                    <text>{to.name}</text>
                </svg>
            )}
            {issue && backHome && (
                <div className="failure">
                    {issue}
                    <button onClick={backHome}>Back home</button>
                </div>
            )}
            {issue && !backHome && <GraphicsFailure studio={studio} issue={issue} retry={retry} />}
            {scene && mode === 'Play' && canvas.current && (
                <PlaySession
                    returnToPlay={returnToPlay}
                    demo={backHome ? view : undefined}
                    backHome={backHome}
                    key={view.testing ? 'private' : studio.room?.round}
                    scene={scene}
                    canvas={canvas.current}
                    studio={studio}
                    audio={audio}
                />
            )}
            {scene && editable && (tool?.gesture && tool.object === from?.id
                ? <MotionSurface tool={tool} scene={scene} studio={studio} />
                : <ViewTools scene={scene} studio={studio} />)}
        </div>
    );
}

function GraphicsFailure({ studio, issue, retry }: { studio: Studio; issue: string; retry: () => void; }) {
    const { mode } = studio.snapshot();
    return (
        <div className="failure">
            {issue}
            <button onClick={retry}>Retry graphics</button>
            {mode === 'Play' || (studio.room && !studio.room.host)
                ? <PlayControls studio={studio} />
                : <button onClick={() => studio.mode('Draw')}>Draw</button>}
        </div>
    );
}
