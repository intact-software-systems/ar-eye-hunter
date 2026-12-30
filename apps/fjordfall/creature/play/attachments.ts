import * as THREE from 'three';
import { tailGeometry, type ClayBody } from '../clay.ts';
import type { Creature, Limb } from '../sketchbook.ts';
import { blendJoin } from './blend-join.ts';
import { isEye } from './eyes.ts';
import { eyeMesh, makeSmile, releaseTree } from './face.ts';
import { softLimb } from './pulls.ts';
interface PartMesh {
    readonly part: Limb;
    readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
}

function makePart(part: Limb, shell?: ClayBody): PartMesh {
    if (isEye(part)) {
        return { part, mesh: eyeMesh(part) };
    }
    const dot = part.points.length === 1;
    const geometry = dot
        ? new THREE.SphereGeometry(part.radius, 24, 16)
        : part.widths || part.radius > .14
        ? softLimb(part.points, part.radius, part.widths)
        : tailGeometry(part.points, part.radius);
    if (dot) {
        geometry.translate(part.points[0].x, part.points[0].y, part.points[0].z);
    }
    if (shell && !dot && (part.widths || part.radius > .14)) {
        blendJoin(geometry, shell, { root: part.points[0], radius: part.widths?.[0] ?? part.radius });
    }
    const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({ color: part.colour, roughness: shell ? .69 : .54 })
    );
    return { part, mesh };
}

export class Attachments {
    readonly parts = new Map<string, PartMesh>();
    private readonly model: THREE.Group;
    private smile?: THREE.Mesh;
    private shell?: ClayBody;
    private eyes: Limb[] = [];

    constructor(model: THREE.Group) {
        this.model = model;
    }
    show(creature: Creature, body?: ClayBody, ghost?: Limb) {
        this.expression(creature, body);
        const keep = new Set<string>();
        for (const part of ghost ? [...creature.parts, ghost] : creature.parts) {
            keep.add(part.id);
            let entry = this.parts.get(part.id);
            if (!entry || entry.part !== part) {
                if (entry) {
                    releaseTree(entry.mesh);
                }
                entry = makePart(part, part.colour === creature.colour ? body : undefined);
                this.parts.set(part.id, entry);
                this.model.add(entry.mesh);
            }
            const material = entry.mesh.material;
            material.opacity = part === ghost ? .45 : 1;
            material.transparent = part === ghost;
            material.depthWrite = part !== ghost;
            entry.mesh.position.z = part.points[0].z * (creature.fullness - (isEye(part) ? 0 : 1));
        }
        for (const [id, entry] of this.parts) {
            if (!keep.has(id)) {
                releaseTree(entry.mesh);
                this.parts.delete(id);
            }
        }

        return this.eyes.map((eye) => this.parts.get(eye.id)!.mesh);
    }
    private expression(creature: Creature, body?: ClayBody) {
        const eyes = creature.parts.filter(isEye);
        if (this.shell !== body || this.eyes.length !== eyes.length || eyes.some((p, i) => p !== this.eyes[i])) {
            this.shell = body;
            this.eyes = eyes;
            if (this.smile) {
                releaseTree(this.smile);
            }
            this.smile = eyes.length === 2 && body ? makeSmile(body, eyes) : undefined;
            if (this.smile) {
                this.model.add(this.smile);
            }
        }
        if (this.smile) {
            this.smile.scale.z = creature.fullness;
        }
    }

    dispose() {
        for (const { mesh } of this.parts.values()) {
            releaseTree(mesh);
        }
        if (this.smile) {
            releaseTree(this.smile);
        }
    }
}
