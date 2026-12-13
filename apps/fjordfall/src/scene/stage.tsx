import { useEffect, useRef, useState } from 'react';

import { bindBuildGestures } from '../controls/bind-build-gestures.ts';
import { PlayControls, PlaySession } from '../controls/play-session.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { FjordScene } from './fjord-scene.ts';

interface StageProps {
    readonly studio: Studio;
    readonly view: StudioView;
    readonly audio: SoundBank;
}
function useScene() {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [scene, setScene] = useState<FjordScene>();
    const [issue, setIssue] = useState('');
    const [generation, reset] = useState(0);
    useEffect(() => {
        const surface = canvas.current!;
        let renderer: FjordScene;
        try {
            renderer = new FjordScene(surface);
        }
        catch {
            setIssue('3D unavailable. Check WebGL and retry.');
            return;
        }
        setScene(renderer);
        setIssue('');
        const observer = new ResizeObserver(() => {
            renderer.resize();
            renderer.draw();
        });
        observer.observe(surface);
        const lost = (event: Event) => {
            event.preventDefault();
            setIssue('Graphics paused.');
            setScene(undefined);
        };
        const restore = () => reset((value) => value + 1);
        surface.addEventListener('webglcontextlost', lost);
        surface.addEventListener('webglcontextrestored', restore);
        return () => {
            observer.disconnect();
            surface.removeEventListener('webglcontextlost', lost);
            surface.removeEventListener('webglcontextrestored', restore);
            renderer.dispose();
        };
    }, [generation]);
    return { canvas, scene, issue, generation, retry: () => reset(generation + 1) };
}
export function Stage({ studio, view, audio }: StageProps) {
    const { canvas, scene, issue, generation, retry } = useScene();
    const { mode, selected, pending, invalid, target } = view;
    const world = view.testing?.world ?? view.world;
    const highlight = world.objects.find((item) => item.id === target?.candidate)?.id;
    const overlay = useRef<SVGSVGElement>(null);
    const from = studio.selection;
    const draft = mode === 'Create' ? from : undefined;
    const to = world.objects.find((item) => item.id === highlight);
    useEffect(() => {
        if (scene && overlay.current && from && to) {
            scene.link = { from, to, overlay: overlay.current };
            scene.draw();
            return () => {
                scene.link = undefined;
            };
        }
    }, [scene, from, to]);
    const picking = !!target;
    useEffect(() => {
        if (!scene) {
            return;
        }
        const items = pending ? [...world.objects.filter((item) => item.id !== pending.id), pending] : world.objects;
        scene.environment(draft ? undefined : world.terrain, view.terrainTool);
        scene.partTool = view.partTool;
        scene.show(draft ? [draft] : items, pending?.id || highlight || selected, !!invalid);
    }, [scene, draft, world, mode, selected, pending, highlight, invalid, view.partTool, view.terrainTool]);
    useEffect(() => {
        if (scene && (mode === 'Build' || mode === 'Create')) {
            return bindBuildGestures(canvas.current!, scene, studio);
        }
    }, [scene, mode, studio, canvas]);
    const pendingId = pending?.id;
    const preview = useRef(false);
    useEffect(() => {
        if (mode === 'Play') {
            preview.current = !!view.testing;
            return;
        }
        if (preview.current) {
            preview.current = false;
            return;
        }
        if ((mode === 'Build' || mode === 'Create') && scene) {
            if (pendingId || picking) {
                scene.focus(undefined);
            }
            else if (selected) {
                scene.focus(studio.selection);
            }
        }
    }, [scene, mode, studio, selected, pendingId, picking, view.testing]);
    return (
        <div className="stage">
            {world.terrain && world.terrain.weather !== 'Clear' && (
                <div className={'weather ' + world.terrain.weather} />
            )}
            <canvas key={generation} ref={canvas} aria-label="Fjordfall landscape" />
            {from && to && (
                <svg className="target-link" ref={overlay} aria-label={from.name + ' to ' + to.name}>
                    <line stroke="#60edc3" strokeWidth="3" strokeDasharray="6 5" />
                    <text>{from.name}</text>
                    <text>{to.name}</text>
                </svg>
            )}
            {issue && (
                <div className="failure">
                    {issue}
                    <button onClick={retry}>Retry graphics</button>
                    {mode === 'Play' || (studio.room && !studio.room.host)
                        ? <PlayControls studio={studio} />
                        : <button onClick={() => studio.mode('Draw')}>Draw</button>}
                </div>
            )}
            {scene && mode === 'Play' && canvas.current && (
                <PlaySession
                    key={studio.room?.round}
                    scene={scene}
                    canvas={canvas.current}
                    studio={studio}
                    audio={audio}
                />
            )}
            {scene && (mode === 'Build' || mode === 'Create') && (
                <div className="view-tools">
                    {mode === 'Build' && <button onClick={() => scene.focus(undefined)}>Map</button>}
                    {selected && !pending && <button onClick={() => scene.focus(studio.selection)}>Focus</button>}
                    <button aria-label="Zoom in" onClick={() => scene.orbit(0, 0, 0.75)}>+</button>
                    <button aria-label="Zoom out" onClick={() => scene.orbit(0, 0, 1.4)}>−</button>
                </div>
            )}
        </div>
    );
}
