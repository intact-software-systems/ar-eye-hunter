import {
    useContext,
    useEffect,
    useState,
    type RefObject
} from 'react';

import { HomeButton } from '../controls/actions/home-button.tsx';
import { PlayControls } from '../controls/actions/session-bar.tsx';
import { bindBuildGestures } from '../controls/build/bind-build-gestures.ts';
import { localSculpt } from '../controls/build/build-selection.ts';
import { ChooseCreation, CreationActions } from '../controls/build/creation-actions.tsx';
import { PlaySession } from '../controls/play-session.tsx';
import { SculptTools } from '../controls/profiles/sculpt-tools.tsx';
import { DrawingModeContext, SpatialTools } from '../controls/profiles/spatial-drawing.tsx';
import type { ReturnToPlay } from '../controls/return-to-play.ts';
import type { SoundBank } from '../controls/sound-bank.ts';
import { WeatherPreview } from '../terrain/authoring/weather-preview.tsx';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { ViewTools } from './camera/view-tools.tsx';
import { MachineMarkers } from './editing/machine-markers.tsx';
import type { FjordScene } from './fjord-scene.ts';
import { hasMidnightSun } from './landscape/daylight.ts';
import { MotionSurface } from './motion-surface.tsx';
import { useStageScene } from './use-stage-scene.ts';

interface StageProps {
    readonly onLantern?: (lit: boolean) => void;
    readonly returnToPlay?: ReturnToPlay;
    readonly home?: () => void;
    readonly backHome?: () => void;
    readonly studio: Studio;
    readonly view: StudioView;
    readonly audio: SoundBank;
}
export function Stage({ studio, view, audio, home, backHome, returnToPlay, onLantern }: StageProps) {
    const drawing = useContext(DrawingModeContext);
    const surface = useStageScene(studio, view, onLantern);
    const { canvas, scene, issue, generation, retry, overlay, from, to, draft, world } = surface;
    const { mode } = view;
    const tool = view.partTool;
    const [cameraOpen, showCamera] = useState(false);
    useEffect(() => {
        showCamera(false);
    }, [mode, draft?.id]);
    const showTray = mode === 'Create' && !view.target && cameraOpen;
    const Tools = drawing?.active === 'Sculpt' ? SculptTools : SpatialTools;
    const spatial = drawing?.active && draft && scene && !studio.room;
    const cameraOnly = !!spatial || showTray || !!view.outline;
    const editable = mode === 'Build' || mode === 'Create';
    return (
        <>
            <div className="stage">
                {mode !== 'Play' && !draft && world.terrain && (
                    <WeatherPreview
                        weather={world.terrain.weather}
                        seconds={0}
                        night={world.terrain.night && !hasMidnightSun(world.terrain)}
                    />
                )}
                <canvas
                    key={generation}
                    ref={canvas}
                    aria-label={draft ? 'Creation workshop' : 'Fjordfall landscape'}
                    aria-description={drawing?.active === 'Sculpt'
                        ? 'Shift and arrows to aim, arrows to shape, Enter to finish. Plus and minus to zoom.'
                        : spatial
                        ? 'Arrows to draw or turn, Enter to finish a stroke. Plus and minus to zoom.'
                        : undefined}
                    tabIndex={editable ? 0 : undefined}
                    aria-keyshortcuts={editable && !cameraOnly ? 'Shift+F10' : undefined}
                />
                {editable && scene && !spatial && (
                    <BuildActions cameraOnly={cameraOnly} canvas={canvas} scene={scene} studio={studio} view={view} />
                )}
                {scene && mode === 'Build' && <MachineMarkers scene={scene} />}
                {from && to && (
                    <svg className="target-link" ref={overlay} aria-label={from.name + ' to ' + to.name}>
                        <line stroke="#60edc3" strokeWidth="3" strokeDasharray="6 5" />
                        <text>{from.name}</text>
                        <text>{to.name}</text>
                    </svg>
                )}
                <StageSession {...{ studio, audio, view, home, backHome, returnToPlay, canvas, scene, issue, retry }} />
                {scene && editable && !spatial && (tool?.gesture && tool.object === from?.id
                    ? <MotionSurface tool={tool} scene={scene} studio={studio} />
                    : <ViewTools scene={scene} studio={studio} open={showTray} show={showCamera} />)}
            </div>
            {spatial && <Tools item={draft} studio={studio} scene={scene} canvas={canvas} close={drawing.close} />}
        </>
    );
}

interface StageSessionProps
    extends StageProps, Pick<ReturnType<typeof useStageScene>, 'canvas' | 'scene' | 'issue' | 'retry'> {}

function StageSession(
    { studio, audio, view, home, backHome, returnToPlay, canvas, scene, issue, retry }: StageSessionProps
) {
    const { mode } = view;
    return (
        <>
            {issue && mode === 'Play' && home && (
                <div className="hud top">
                    <HomeButton studio={studio} home={home} />
                </div>
            )}
            {issue && <GraphicsFailure studio={studio} issue={issue} retry={retry} backHome={backHome} />}
            {scene && mode === 'Play' && canvas.current && (
                <PlaySession
                    returnToPlay={returnToPlay}
                    home={home}
                    demo={backHome ? view : undefined}
                    backHome={backHome}
                    key={view.testing ? 'private' : studio.room?.round}
                    scene={scene}
                    canvas={canvas.current}
                    studio={studio}
                    audio={audio}
                />
            )}
        </>
    );
}

interface BuildActionsProps {
    readonly cameraOnly: boolean;
    readonly studio: Studio;
    readonly scene: FjordScene;
    readonly canvas: RefObject<HTMLCanvasElement | null>;
    readonly view: StudioView;
}

function BuildActions({ studio, scene, canvas, view, cameraOnly }: BuildActionsProps) {
    const { mode } = view;
    const brush = localSculpt(view) ? view.brush : undefined;
    const [actions, setActions] = useState('');
    const [choices, choose] = useState<string[]>();
    useEffect(() => {
        setActions('');
        if (canvas.current) {
            return bindBuildGestures({
                canvas: canvas.current,
                scene,
                studio,
                actions: (id, ids) => {
                    setActions(id);
                    choose(ids);
                }
            }, cameraOnly);
        }
    }, [scene, mode, studio, canvas, cameraOnly, brush]);

    const item = studio.selection;
    const mirror =
        mode === 'Create' && !view.partTool && (view.tool === 'Add' || view.tool === 'Remove' || view.tool === 'Paint')
            ? view.brush.mirror
            : 'Off';
    useEffect(() => {
        scene.showMirror(mirror);
    }, [scene, mirror, item]);
    if (choices && mode === 'Build') {
        return <ChooseCreation studio={studio} ids={choices} dismiss={() => choose(undefined)} />;
    }
    return actions && item?.id === actions
        ? <CreationActions scene={scene} studio={studio} item={item} dismiss={() => setActions('')} />
        : null;
}

interface GraphicsFailureProps {
    readonly studio: Studio;
    readonly issue: string;
    readonly retry: () => void;
    readonly backHome: StageProps['backHome'];
}

function GraphicsFailure({ studio, issue, retry, backHome }: GraphicsFailureProps) {
    if (backHome) {
        return (
            <div className="failure">
                {issue}
                <button onClick={backHome}>Back home</button>
            </div>
        );
    }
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
