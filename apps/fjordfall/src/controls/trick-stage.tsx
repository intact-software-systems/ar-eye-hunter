import {
    useEffect,
    useRef,
    useState,
    type RefObject
} from 'react';
import * as THREE from 'three';

import { CreationMesh } from '../scene/creation-mesh.ts';
import { SurfaceAtlas } from '../scene/voxel-mesh.ts';
import type { TrickMove } from '../world/companion-choice.ts';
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

export function TrickStage({ drawing, move, progress, reduced }: TrickStageProps) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const stage = useRef<ReturnType<typeof createTrickStage> | undefined>(undefined);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const node = canvas.current;
        if (!node) {
            return;
        }
        try {
            stage.current = createTrickStage(node, drawing);
        }
        catch {
            setFailed(true);
            return;
        }
        return () => {
            stage.current?.dispose();
            stage.current = undefined;
        };
    }, [drawing]);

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

export function createTrickStage(canvas: HTMLCanvasElement, drawing: WorldObject) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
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
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        atlas = new SurfaceAtlas();
        model = new CreationMesh(drawing, atlas.material);
        const view = startStage(canvas, renderer, createPivot(model));
        return {
            draw: view.draw,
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

function startStage(canvas: HTMLCanvasElement, renderer: THREE.WebGLRenderer, pivot: THREE.Group) {
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(0xfff6da, 2.3);
    sun.position.set(-3, 6, 4);
    scene.add(pivot, sun, new THREE.HemisphereLight(0xeefaff, 0xcbc0bc, 1.95));

    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 10);
    camera.position.z = 4;
    function resize() {
        const { clientWidth, clientHeight } = canvas;
        if (!clientWidth || !clientHeight) {
            return;
        }
        renderer.setSize(clientWidth, clientHeight, false);
        const aspect = clientWidth / clientHeight;
        camera.left = -1.05 * Math.max(1, aspect * 1.35);
        camera.right = -camera.left;
        camera.top = camera.right / aspect;
        camera.bottom = -camera.top;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
    }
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
    return {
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
