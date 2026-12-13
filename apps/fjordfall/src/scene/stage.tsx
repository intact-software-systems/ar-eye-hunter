import { useEffect, useRef, useState } from 'react';

import { bindBuildGestures } from '../controls/bind-build-gestures.ts';
import { CreationActions } from '../controls/creation-actions.tsx';
import { PlayControls, PlaySession } from '../controls/play-session.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { FjordScene } from './fjord-scene.ts';
import { ViewTools } from './view-tools.tsx';

interface StageProps {
    readonly studio: Studio;
    readonly view: StudioView;
    readonly audio: SoundBank;
}
function useScene(studio: Studio) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [scene, setScene] = useState<FjordScene>();
    const [issue, setIssue] = useState('');
    const [generation, reset] = useState(0);
    useEffect(() => {
        const surface = canvas.current!;
        let renderer: FjordScene;
        try {
            renderer = new FjordScene(surface, studio.graphics);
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
            studio.graphics.recover();
            renderer.dispose();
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
    }, [generation, studio]);
    return { canvas, scene, issue, generation, retry: () => reset(generation + 1) };
}
export function Stage({ studio, view, audio }: StageProps) {
    const { canvas, scene, issue, generation, retry } = useScene(studio);
    const choice = studio.graphics.choice;
    useEffect(() => scene?.draw(), [choice, scene]);
    const { mode, selected, pending, invalid, target } = view;
    const [actions, setActions] = useState('');
    const editable = mode === 'Build' || mode === 'Create';
    const world = view.testing?.world ?? view.world;
    const highlight = world.objects.find((item) => item.id === target?.candidate)?.id;
    const overlay = useRef<SVGSVGElement>(null);
    const from = studio.selection;
    const draft = mode === 'Create' && !target ? from : undefined;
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
        const moving = pending ? [pending, ...(view.companions ?? [])] : [];
        const ids = moving.map((item) => item.id);
        const items = pending ? [...world.objects.filter((item) => !ids.includes(item.id)), ...moving] : world.objects;
        scene.environment(draft ? undefined : world.terrain, view.terrainTool);
        scene.partTool = view.testing ? undefined : view.partTool;
        scene.show(draft ? [draft] : items, pending?.id || highlight || selected, !!invalid, ids, !!draft, view.multi);
        if (mode === 'Build' || mode === 'Create') {
            const purpose = picking ? 'target' : pending ? 'placement' : undefined;
            const opened = scene.edit({
                purpose,
                mode: picking ? 'Build' : mode,
                worldId: world.id,
                room: studio.room?.code,
                item: picking ? undefined : pending ?? from
            });
            if (purpose === 'placement' && opened === 'fresh') {
                scene.orbit(0, 0.35, 2.5);
            }
            if (picking && opened === 'fresh') {
                scene.focus(undefined);
            }
        }
    }, [
        scene,
        studio,
        from,
        picking,
        draft,
        world,
        mode,
        selected,
        pending,
        highlight,
        invalid,
        view.multi,
        view.companions,
        view.partTool,
        view.terrainTool
    ]);
    useEffect(() => {
        setActions('');
        if (scene && editable) {
            return bindBuildGestures({ canvas: canvas.current!, scene, studio, actions: setActions });
        }
    }, [scene, mode, studio, canvas, editable]);

    return (
        <div className="stage">
            {!draft && world.terrain && world.terrain.weather !== 'Clear' && (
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
                    key={view.testing ? 'private' : studio.room?.round}
                    scene={scene}
                    canvas={canvas.current}
                    studio={studio}
                    audio={audio}
                />
            )}
            {scene && (mode === 'Build' || mode === 'Create') && <ViewTools scene={scene} studio={studio} />}
        </div>
    );
}
