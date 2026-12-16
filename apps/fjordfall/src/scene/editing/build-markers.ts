import * as THREE from 'three';

import { type SceneHit } from '../../drawing/extrusion.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';

export interface BuildMarker extends SceneHit {
    readonly colour: string;
}

const forward = new THREE.Vector3(0, 0, 1);

export class BuildMarkers extends THREE.Group {
    private readonly rings: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[] = [];

    show(markers: readonly BuildMarker[], objects: ReadonlyMap<string, CreationMesh>) {
        let count = 0;
        for (const marker of markers) {
            const entry = objects.get(marker.id);
            if (!entry?.root.visible || marker.face < 0 || marker.face > 5) {
                continue;
            }
            for (const { surface } of entry.pieces) {
                const index = resolveFaceIndex(surface.faces, marker.block * 6 + marker.face);
                if (index < 0 || !surface.mesh.visible) {
                    continue;
                }
                const ring = this.rings[count++] ?? this.createRing();
                ring.material.color.set(marker.colour);
                ring.visible = true;
                placeRing(ring, surface.mesh, index);
                break;
            }
        }
        for (let index = count; index < this.rings.length; index++) {
            this.rings[index].visible = false;
        }
        return count;
    }

    private readonly cameraPoint = new THREE.Vector3();

    fit(camera: THREE.Camera, height: number) {
        if (!height) {
            return;
        }
        for (const ring of this.rings) {
            if (!ring.visible) {
                continue;
            }
            const distance = camera instanceof THREE.PerspectiveCamera
                ? -this.cameraPoint.copy(ring.position).applyMatrix4(camera.matrixWorldInverse).z
                : 1;
            // Match a 20 CSS pixel diameter before foreshortening by the face angle.
            const diameter = 40 * Math.max(0, distance) / (height * camera.projectionMatrix.elements[5]);
            ring.scale.setScalar(diameter);
        }
    }

    private createRing() {
        const ring = new THREE.Mesh(
            new THREE.RingGeometry(.24, .44, 24),
            new THREE.MeshBasicMaterial({ depthWrite: false, polygonOffset: true, polygonOffsetUnits: -3 })
        );
        const outline = new THREE.Mesh(
            new THREE.RingGeometry(.17, .5, 24),
            new THREE.MeshBasicMaterial({
                color: '#12212c',
                depthWrite: false,
                polygonOffset: true,
                polygonOffsetUnits: -2
            })
        );
        ring.renderOrder = 2;
        outline.renderOrder = 1;
        ring.raycast = outline.raycast = () => {};
        ring.add(outline);
        this.rings.push(ring);
        this.add(ring);
        return ring;
    }
}

// exposedFaces emits each block's faces in ascending code order, even for isolated parts.
function resolveFaceIndex(faces: readonly number[], code: number) {
    let low = 0, high = faces.length;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (faces[middle] < code) {
            low = middle + 1;
        }
        else {
            high = middle;
        }
    }
    return faces[low] === code ? low : -1;
}

function placeRing(ring: THREE.Mesh, mesh: THREE.Mesh, index: number) {
    const { position, normal } = mesh.geometry.attributes;
    const corner = index * 4;
    const opposite = new THREE.Vector3().fromBufferAttribute(position, corner + 2);
    const axis = new THREE.Vector3().fromBufferAttribute(normal, corner);
    ring.position.fromBufferAttribute(position, corner).lerp(opposite, .5);
    ring.quaternion.setFromUnitVectors(forward, axis);
    ring.scale.setScalar(1);
    // Keep the marker out of creation bounds, selections and raycasts.
    ring.applyMatrix4(mesh.matrixWorld);
}
