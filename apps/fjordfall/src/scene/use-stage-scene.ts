import {
    useContext,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type RefObject
} from 'react';

import { DrawingModeContext } from '../controls/profiles/spatial-drawing.tsx';
import { useAmbientWildlife, useExplorer } from '../controls/settings/device-settings.tsx';
import { challengeName } from '../games/creative/challenge.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { bindBuildAim, bindBuildPointers } from './editing/bind-build-pointers.ts';
import { FjordScene } from './fjord-scene.ts';

interface SceneSurface {
    readonly canvas: RefObject<HTMLCanvasElement | null>;
    readonly scene: FjordScene | undefined;
    readonly issue: string;
    readonly generation: number;
    readonly retry: () => void;
}

interface StageScene extends SceneSurface, SceneContents {
    readonly overlay: RefObject<SVGSVGElement | null>;
}

interface SceneContents {
    readonly from: Studio['selection'];
    readonly to: Studio['selection'];
    readonly draft: StudioView['draft'];
    readonly world: StudioView['world'];
}

function useScene(studio: Studio, onLantern: ((lit: boolean) => void) | undefined): SceneSurface {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [scene, setScene] = useState<FjordScene>();
    const [issue, setIssue] = useState('');
    const [generation, reset] = useState(0);
    useLayoutEffect(() => {
        const surface = canvas.current!;
        let renderer: FjordScene;
        try {
            renderer = new FjordScene(surface, studio.graphics);
        }
        catch {
            setIssue('3D unavailable. Check WebGL and retry.');
            return;
        }
        if (onLantern) {
            renderer.water.startLantern(onLantern, () => renderer.draw());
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
            renderer.water.stopLantern();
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
            renderer.water.stopLantern();
            renderer.dispose();
        };
    }, [generation, studio, onLantern]);
    return { canvas, scene, issue, generation, retry: () => reset(generation + 1) };
}

export function useStageScene(
    studio: Studio,
    view: StudioView,
    onLantern: ((lit: boolean) => void) | undefined
): StageScene {
    const surface = useScene(studio, onLantern);
    const { scene } = surface;
    const wildlife = useAmbientWildlife();
    const { explorer } = useExplorer();
    useLayoutEffect(() => scene?.dressExplorer(explorer), [scene, explorer]);
    useLayoutEffect(() => scene?.showWildlife(wildlife), [scene, wildlife]);
    const overlay = useRef<SVGSVGElement>(null);
    const { from, to, draft, world } = useSceneContents(scene, studio, view);
    useBuildPointers(surface, studio, view);

    const choice = studio.graphics.choice;
    useEffect(() => scene?.draw(), [choice, scene]);
    useEffect(() => {
        if (scene && overlay.current && from && to) {
            scene.link = { from, to, overlay: overlay.current };
            scene.draw();
            return () => {
                scene.link = undefined;
            };
        }
    }, [scene, from, to]);
    return { ...surface, overlay, from, to, draft, world };
}

function useSceneContents(scene: FjordScene | undefined, studio: Studio, view: StudioView): SceneContents {
    const { mode, selected, pending, invalid, target } = view;
    const world = view.testing?.world ?? view.world;
    const to = world.objects.find((item) => item.id === target?.candidate);
    const thickness = useContext(DrawingModeContext)?.thickness;
    const from = view.outline?.model ?? thickness ?? studio.selection;
    const draft = mode === 'Create' && !target ? from : undefined;
    const picking = !!target;
    const room = studio.room?.code;
    const initialGroup = useRef<StudioView['multi']>(undefined);
    // Configure the workshop before resize, quality or power changes can draw the default landscape.
    useLayoutEffect(() => {
        if (!scene) {
            return;
        }
        const { items, ghosts } = resolveSceneObjects(world, draft, view);
        const soloPlacement = mode === 'Build' && !!pending && !room && !view.testing && !world.game &&
            !challengeName(world);
        scene.environment(draft ? undefined : world.terrain, view.terrainTool, world.game);
        scene.partTool = view.testing ? undefined : view.partTool;
        scene.show(
            items,
            pending?.id || to?.id || selected,
            pending || draft || view.multi
                ? { invalid: !!invalid, ghosts, isolated: !!draft, multi: view.multi, soloPlacement }
                : false
        );
        // Frame a batch of copies once. Subsequent selection taps must not move the camera.
        initialGroup.current = view.multi ? initialGroup.current ?? view.multi : undefined;
        const group = initialGroup.current;
        const companions = group && group.length > 1
            ? world.objects.filter((item) => group.includes(item.id))
            : view.companions;
        openCamera(scene, { mode, pending, companions, picking, worldId: world.id, room, from });
    }, [
        scene,
        room,
        from,
        picking,
        draft,
        world,
        mode,
        selected,
        pending,
        to?.id,
        invalid,
        view.multi,
        view.companions,
        view.testing,
        view.partTool,
        view.terrainTool,
        studio.graphics.fineCurves
    ]);

    return { from, to, draft, world };
}

interface SceneObjects {
    readonly items: StudioView['world']['objects'];
    readonly ghosts: string[];
}

function resolveSceneObjects(
    world: StudioView['world'],
    draft: StudioView['draft'],
    { pending, companions }: StudioView
): SceneObjects {
    if (draft) {
        return { items: [draft], ghosts: [] };
    }
    if (!pending) {
        return { items: world.objects, ghosts: [] };
    }
    const moving = [pending, ...(companions ?? [])];
    const ghosts = moving.map((item) => item.id);
    const stationary = world.objects.filter((item) => !ghosts.includes(item.id));
    return { items: [...stationary, ...moving], ghosts };
}

function useBuildPointers({ scene, canvas }: SceneSurface, studio: Studio, view: StudioView) {
    const { selected, world } = view;
    const sharedBuild =
        view.mode === 'Build' && !view.pending && !view.testing && !view.target && !view.multi && !view.terrainTool
            ? studio.room
            : undefined;
    useLayoutEffect(() => {
        if (sharedBuild && scene && canvas.current) {
            return bindBuildPointers(canvas.current, scene, studio);
        }
    }, [scene, sharedBuild, selected, view.partTool, world, canvas, studio]);

    // Rebuilding meshes after a paint tap must not cancel the pending face relay.
    useLayoutEffect(() => {
        if (sharedBuild && scene && canvas.current) {
            return bindBuildAim(canvas.current, scene, studio);
        }
    }, [scene, sharedBuild, selected, view.tool, view.partTool, world.id, canvas, studio]);
}

interface CameraSelection {
    readonly mode: StudioView['mode'];
    readonly companions: StudioView['companions'];
    readonly pending: StudioView['pending'];
    readonly picking: boolean;
    readonly worldId: string;
    readonly room: string | undefined;
    readonly from: Studio['selection'];
}

function openCamera(scene: FjordScene, { mode, pending, companions, picking, worldId, room, from }: CameraSelection) {
    if (mode !== 'Build' && mode !== 'Create') {
        return;
    }
    const identity = { worldId, room };
    if (picking) {
        if (scene.edit({ ...identity, purpose: 'target', mode: 'Build' }) === 'fresh') {
            scene.focus(undefined);
        }
        return;
    }
    scene.edit({
        ...identity,
        purpose: pending ? 'placement' : undefined,
        companions,
        mode,
        item: pending ?? from
    });
}
