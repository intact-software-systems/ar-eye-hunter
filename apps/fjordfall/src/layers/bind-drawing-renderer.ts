import * as THREE from 'three';
import { computeSize, computeVolume, type Sketch } from '../drawing/extrusion.ts';
import { nearClip, verticalFovDegrees } from '../play/visibility.ts';
import { fitFrame } from '../scene/camera/camera-fit.ts';
import { createVoxelMesh, SurfaceAtlas, type VoxelMesh } from '../scene/voxel-mesh.ts';

const initialYaw = 0.48;
const initialElevation = 0.28;

export function bindDrawingRenderer(canvas: HTMLCanvasElement, report: (label: string) => void) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
    const { material } = new SurfaceAtlas();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1b3042);
    const sun = new THREE.DirectionalLight(0xfff6da, 2.3);
    sun.position.set(-3, 6, 4);
    scene.add(sun, new THREE.HemisphereLight(0xeefaff, 0xcbc0bc, 1.95));
    const camera = new THREE.PerspectiveCamera(verticalFovDegrees, 1, nearClip, 100);
    let yaw = initialYaw, elevation = initialElevation;
    let surface: VoxelMesh | undefined;
    let bounds = { width: 0, height: 0, depth: 0 };
    let next: Sketch | undefined, shown: Sketch | undefined;
    let frame = 0;
    function update(sketch: Sketch) {
        if (surface) {
            scene.remove(surface.mesh);
            surface.mesh.geometry.dispose();
            surface = undefined;
        }
        const volume = computeVolume(sketch);
        if (!volume.count) {
            report('Draw to preview');
            return;
        }
        bounds = computeSize(volume);
        surface = createVoxelMesh(volume, material);
        surface.mesh.position.y = -bounds.height / 2;
        scene.add(surface.mesh);
        report(
            [volume.maxX - volume.minX + 1, volume.maxRow - volume.minRow + 1, volume.maxZ - volume.minZ + 1].join(
                ' × '
            )
        );
    }
    function render() {
        frame = 0;
        if (next && next !== shown) {
            update(next);
            shown = next;
        }
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (!w || !h) {
            return;
        }
        const ratio = Math.min(devicePixelRatio, 2);
        const width = Math.round(w * ratio), height = Math.round(h * ratio);
        if (canvas.width !== width || canvas.height !== height) {
            renderer.setSize(width, height, false);
        }
        if (camera.aspect !== w / h) {
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
        }
        if (surface) {
            const { distance } = fitFrame(bounds, { yaw, elevation, aspect: camera.aspect });
            const horizontal = distance * Math.cos(elevation);
            camera.position.set(horizontal * Math.sin(yaw), distance * Math.sin(elevation), horizontal * Math.cos(yaw));
            camera.lookAt(0, 0, 0);
        }
        renderer.render(scene, camera);
    }
    function schedule() {
        if (!frame) {
            frame = requestAnimationFrame(render);
        }
    }
    const resize = new ResizeObserver(schedule);
    resize.observe(canvas);
    return {
        show(sketch: Sketch) {
            if (next === sketch) {
                return;
            }
            next = sketch;
            schedule();
        },
        rotate(dx: number, dy: number) {
            yaw += dx;
            elevation = Math.max(-1.55, Math.min(1.55, elevation + dy));
            schedule();
        },
        reset() {
            yaw = initialYaw;
            elevation = initialElevation;
            schedule();
        },
        dispose() {
            resize.disconnect();
            cancelAnimationFrame(frame);
            surface?.mesh.geometry.dispose();
            material.map?.dispose();
            material.dispose();
            renderer.dispose();
        }
    };
}
