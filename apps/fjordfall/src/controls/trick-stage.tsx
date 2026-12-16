import {
    useEffect,
    useRef,
    useState,
    type RefObject
} from 'react';
import * as THREE from 'three';

import { createCompanionHouse } from '../scene/companion-house.ts';
import { CreationMesh } from '../scene/creation-mesh.ts';
import { disposeTree } from '../scene/dispose-tree.ts';
import { startLifePerformance, type LifePerformance } from '../scene/life-performance.ts';
import { SurfaceAtlas } from '../scene/voxel-mesh.ts';
import type { CompanionHouse, TrickMove } from '../world/companion-choice.ts';
import type { WorldObject } from '../world/fjord-world.ts';

interface TrickStageProps {
    readonly drawing: WorldObject;
    readonly move: TrickMove | undefined;
    readonly progress: RefObject<number>;
    readonly reduced: boolean;
}

interface TrickPose {
    readonly lift: number;
    readonly yaw: number;
    readonly roll: number;
}

function useStage(drawing: WorldObject, level = 3) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const stage = useRef<ReturnType<typeof createTrickStage> | undefined>(undefined);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const node = canvas.current;
        if (!node) {
            return;
        }
        try {
            stage.current = createTrickStage(node, drawing, level);
        }
        catch {
            setFailed(true);
            return;
        }
        return () => {
            stage.current?.dispose();
            stage.current = undefined;
        };
    }, [drawing, level]);
    return { canvas, stage, failed };
}

interface LifeStageProps extends LifePerformance {
    readonly drawing: WorldObject;
    readonly replay: number;
}

export function LifeStage({ drawing, level, replay, reduced, reaction, onFinish }: LifeStageProps) {
    const { canvas, stage, failed } = useStage(drawing, level);
    useEffect(() => {
        const preview = stage.current;
        if (!preview) {
            onFinish();
            return;
        }
        return startLifePerformance(preview.life, { level, reduced, reaction, onFinish });
    }, [drawing, level, replay, reduced, reaction, onFinish, stage]);
    return failed ? <p>Preview unavailable</p> : <canvas ref={canvas} aria-label="Living drawing" />;
}

export function HomePreview({ drawing, design }: { readonly drawing: WorldObject; readonly design: CompanionHouse; }) {
    const { canvas, stage, failed } = useStage(drawing);
    useEffect(() => {
        stage.current?.showHome(design);
    }, [drawing, design, stage]);
    return failed ? <p>Preview unavailable</p> : <canvas ref={canvas} aria-label="Home preview" />;
}

export function TrickStage({ drawing, move, progress, reduced }: TrickStageProps) {
    const { canvas, stage, failed } = useStage(drawing);

    useEffect(() => {
        const preview = stage.current;
        if (!preview) {
            return;
        }
        let frame = 0;
        function tick() {
            preview?.draw(computeTrickPose(move, progress.current, reduced));
            if (move && !reduced) {
                frame = requestAnimationFrame(tick);
            }
        }
        tick();
        return () => cancelAnimationFrame(frame);
    }, [drawing, move, progress, reduced]);

    return failed
        ? <p>Preview unavailable</p>
        : <canvas ref={canvas} aria-label="Trick stage" style={{ position: 'static', touchAction: 'pan-y' }} />;
}

export function computeTrickPose(move: TrickMove | undefined, progress: number, reduced: boolean): TrickPose {
    if (reduced || !move) {
        return { lift: 0, yaw: 0, roll: 0 };
    }
    return {
        lift: move === 'Hop' ? 2.6 * progress * (1 - progress) : 0,
        yaw: move === 'Spin' ? Math.PI * 2 * progress : 0,
        roll: move === 'Wiggle' ? .37 * Math.sin(4 * Math.PI * progress) : 0
    };
}

export function createTrickStage(canvas: HTMLCanvasElement, drawing: WorldObject, level = 3) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: level > 0, alpha: true });
    let atlas: SurfaceAtlas | undefined;
    let model: CreationMesh | undefined;
    function dispose(failed = false) {
        model?.dispose();
        atlas?.material.dispose();
        atlas?.map.dispose();
        renderer.dispose();
        if (failed || !canvas.isConnected) {
            renderer.forceContextLoss();
        }
    }
    try {
        renderer.setPixelRatio(Math.min(devicePixelRatio, level === 0 ? 1 : 2));
        atlas = new SurfaceAtlas();
        model = new CreationMesh(drawing, atlas.material);
        const view = startStage(canvas, renderer, createPivot(model));
        return {
            life: { ...view.life, model },
            atlas,
            draw: view.draw,
            showHome: view.showHome,
            dispose() {
                view.stop();
                dispose();
            }
        };
    }
    catch (error) {
        dispose(true);
        throw error;
    }
}

function watchStage(canvas: HTMLCanvasElement, resize: () => void) {
    const observer = new ResizeObserver(resize);
    function stop() {
        canvas.removeEventListener('webglcontextrestored', resize);
        observer.disconnect();
    }
    try {
        observer.observe(canvas);
        canvas.addEventListener('webglcontextrestored', resize);
        resize();
    }
    catch (error) {
        stop();
        throw error;
    }
    return stop;
}

function seatDrawing(pivot: THREE.Group, floor: number) {
    pivot.scale.multiplyScalar(.79);
    const bounds = new THREE.Box3().setFromObject(pivot, true);
    pivot.position.y = floor - (bounds.isEmpty() ? 0 : bounds.min.y);
}

function startStage(canvas: HTMLCanvasElement, renderer: THREE.WebGLRenderer, pivot: THREE.Group) {
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(0xfff6da, 2.3);
    sun.position.set(-3, 6, 4);
    scene.add(pivot, sun, new THREE.HemisphereLight(0xeefaff, 0xcbc0bc, 1.95));

    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 10);
    camera.position.z = 4;
    let house: THREE.Group | undefined;
    function resize() {
        const { clientWidth, clientHeight } = canvas;
        if (!clientWidth || !clientHeight) {
            return;
        }
        renderer.setSize(clientWidth, clientHeight, false);
        const aspect = clientWidth / clientHeight;
        camera.left = house ? -Math.max(2.45, aspect * 1.88) : -1.05 * Math.max(1, aspect * 1.35);
        camera.right = -camera.left;
        camera.top = camera.right / aspect;
        camera.bottom = -camera.top;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
    }
    function clearHouse() {
        if (house) {
            house.removeFromParent();
            disposeTree(house);
            house = undefined;
        }
    }
    function stop() {
        clearHouse();
        unwatch();
    }
    const unwatch = watchStage(canvas, resize);
    return {
        life: { scene, camera, renderer, pivot },
        showHome(design: CompanionHouse) {
            if (!house) {
                seatDrawing(pivot, -1.34);
                scene.rotation.set(.18, -.17, 0);
            }
            clearHouse();
            house = createCompanionHouse(design);
            house.position.y = -1.34;
            scene.add(house);
            resize();
        },
        draw({ lift, yaw, roll }: TrickPose) {
            pivot.position.y = lift - .32;
            pivot.rotation.set(.15, yaw + .24, roll, 'ZXY');
            renderer.render(scene, camera);
        },
        stop
    };
}

function createPivot(model: CreationMesh) {
    model.build();
    if (model.face) {
        model.root.quaternion.copy(model.face.root.getWorldQuaternion(new THREE.Quaternion()).invert());
    }
    // Fit the whole rotation, including mounted parts, with room above for a hop.
    const bounds = new THREE.Box3().setFromObject(model.root, true);
    const pivot = new THREE.Group();
    model.root.position.copy(bounds.getCenter(new THREE.Vector3())).negate();
    pivot.add(model.root);
    pivot.scale.setScalar(2 / Math.max(.001, bounds.getSize(new THREE.Vector3()).length()));
    return pivot;
}

interface ModelPreviewProps {
    readonly label: string;
    readonly yaw?: number;
    readonly drawing: WorldObject;
    readonly level: number;
    readonly paused: boolean;
}

export function ModelPreview({ drawing, level, paused, label, yaw = 0 }: ModelPreviewProps) {
    const { canvas, stage, failed } = useStage(drawing, level);
    useEffect(() => {
        const preview = stage.current;
        if (!preview) {
            return;
        }
        const render = () => {
            preview.atlas.animate(performance.now() / 1000, paused);
            preview.draw({ lift: .32, yaw, roll: 0 });
        };
        render();
        if (!paused) {
            const timer = window.setInterval(render, 125);
            return () => window.clearInterval(timer);
        }
    }, [stage, drawing, paused, level, yaw]);
    return failed ? <p>Preview unavailable</p> : <canvas ref={canvas} aria-label={label} />;
}
