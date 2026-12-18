import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

import { disposeTree } from '../../scene/dispose-tree.ts';
import { ExplorerModel } from '../../scene/explorer/explorer-model.ts';
import type { Explorer } from './explorer.ts';

interface Preview {
    readonly design: Explorer;
    readonly yaw: number;
    readonly walking: boolean;
}

export function ExplorerPreview(props: Preview) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const latest = useRef(props);
    const [failed, fail] = useState(false);
    useEffect(() => {
        latest.current = props;
    }, [props]);
    useEffect(() => {
        try {
            return startPreview(canvas.current!, latest);
        }
        catch {
            fail(true);
        }
    }, []);
    return failed ? <p>Preview unavailable</p> : <canvas ref={canvas} aria-label="Explorer preview" />;
}

function fitPreview(camera: THREE.OrthographicCamera, ratio: number, design: Explorer) {
    const halfWidth = design.wear?.Wings ? 1.25 : .85;
    camera.top = Math.max(1.35, halfWidth / ratio);
    camera.bottom = -camera.top;
    camera.right = camera.top * ratio;
    camera.left = -camera.right;
    camera.updateProjectionMatrix();
}

function startPreview(canvas: HTMLCanvasElement, latest: { readonly current: Preview; }) {
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 12);
    camera.position.set(0, 1.1, 5);
    const sun = new THREE.DirectionalLight(0xfff6da, 2.3);
    sun.position.set(-3, 6, 4);
    scene.add(sun, new THREE.HemisphereLight(0xeefaff, 0xcbc0bc, 1.95));
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    let model: ExplorerModel | undefined;
    let design: Explorer | undefined;
    let frame = 0;
    const size = new THREE.Vector2();
    function paint(now: number) {
        const { clientWidth: width, clientHeight: height } = canvas;
        const next = latest.current;
        renderer.getSize(size);
        const resized = size.x !== width || size.y !== height;
        if (width && height && (resized || design !== next.design)) {
            fitPreview(camera, width / height, next.design);
            if (resized) {
                renderer.setSize(width, height, false);
            }
        }
        if (!model || design !== next.design) {
            if (model) {
                scene.remove(model);
                disposeTree(model);
            }
            design = next.design;
            model = new ExplorerModel(design);
            scene.add(model);
        }
        model.rotation.y = Math.PI + next.yaw;
        if (next.walking && motion.matches) {
            // Show a single mid-stride pose when the player explicitly asks to see movement.
            model.pose(.17, { walking: true, reduced: false });
        }
        else {
            model.pose(now / 1000, { walking: next.walking, reduced: motion.matches });
        }
        renderer.render(scene, camera);
        frame = requestAnimationFrame(paint);
    }
    frame = requestAnimationFrame(paint);
    return () => {
        cancelAnimationFrame(frame);
        disposeTree(scene);
        renderer.dispose();
        if (!canvas.isConnected) {
            renderer.forceContextLoss();
        }
    };
}
