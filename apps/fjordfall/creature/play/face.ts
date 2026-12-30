import * as THREE from 'three';
import type { ClayBody } from '../clay.ts';
import type { Limb } from '../sketchbook.ts';

function detail(geometry: THREE.BufferGeometry, colour: number) {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: colour }));
    mesh.raycast = () => {};
    return mesh;
}

export function eyeMesh(part: Limb) {
    const eye = new THREE.Mesh(
        new THREE.SphereGeometry(1, 32, 24),
        new THREE.MeshStandardMaterial({ color: 0x252039, roughness: .32 })
    );
    const root = part.points[0];
    eye.position.set(root.x, root.y, root.z);
    eye.scale.set(part.radius * .92, part.radius * 1.08, part.radius);
    const gleam = detail(new THREE.SphereGeometry(.235, 16, 12), 0xfffdf6);
    gleam.position.set(-.28, .37, .83);
    const glint = detail(new THREE.SphereGeometry(.105, 12, 8), 0xe3faff);
    glint.position.set(.29, -.21, .92);
    eye.add(gleam, glint);
    return eye;
}

function smilePath(shell: ClayBody, pair: readonly Limb[], lower: boolean) {
    const [a, b] = pair.map((p) => p.points[0]);
    const r = pair[0].radius;
    const path: THREE.Vector3[] = [];
    for (let i = -4; i <= 4; i++) {
        const x = (a.x + b.x) / 2 + i * (lower ? .135 : .19) * r;
        const y = a.y - r * ((lower ? 2.08 : 1.22) - .38 * (i / 4) ** 2);
        const z = shell.surface(x, y);
        if (z === undefined) {
            return;
        }
        path.push(new THREE.Vector3(x, y, z));
    }
    const depths = path.map((p) => p.z);
    if (Math.max(...depths) - Math.min(...depths) <= r * .9) {
        return path;
    }
}

export function makeSmile(shell: ClayBody, pair: readonly Limb[]) {
    const path = smilePath(shell, pair, false) ?? smilePath(shell, pair, true);
    if (!path) {
        return;
    }
    const r = pair[0].radius;
    const line = new THREE.CatmullRomCurve3(path);
    const smile = detail(new THREE.TubeGeometry(line, 16, .135 * r, 10, false), 0x302139);
    for (const point of [path[0], path[8]]) {
        const end = detail(new THREE.SphereGeometry(.135 * r, 12, 8), 0x302139);
        end.position.copy(point);
        smile.add(end);
    }
    return smile;
}

export function releaseTree(mesh: THREE.Mesh) {
    mesh.removeFromParent();
    mesh.traverse((child) => {
        if (child instanceof THREE.Mesh) {
            child.geometry.dispose();
            child.material.dispose();
        }
    });
}
