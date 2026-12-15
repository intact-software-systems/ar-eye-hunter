import * as THREE from 'three';

import {
    parseRigidModel,
    ThreeRigidModels,
    type RigidInstance
} from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import { lagoonLantern, resolveLanternArrival } from '../../home/lagoon.ts';
import type { PlayFrame } from '../../play/solo-play.ts';

const beacon = 'atlas-beacon';
const idle = 0x58e6ff;
const lit = 0xffbf36;

export function createDefaultShoreLantern(onLantern: (lit: boolean) => void, redraw: () => void) {
    return new ShoreLantern({
        files: import.meta.env.GAME_ASSET_FILES ?? {},
        baseUrl: import.meta.env.BASE_URL,
        fetch: globalThis.fetch,
        parse: parseRigidModel,
        onLantern,
        redraw
    });
}

export namespace ShoreLantern {
    export interface Core {
        readonly model: RigidInstance;
        readonly detail: number;
    }

    export interface Dependencies extends ThreeRigidModels.Dependencies {
        readonly onLantern: (lit: boolean) => void;
        readonly redraw: () => void;
    }
}

export class ShoreLantern {
    readonly root = new THREE.Group();
    private readonly dependencies: ShoreLantern.Dependencies;
    private readonly models: ThreeRigidModels;
    private readonly light = new THREE.MeshBasicMaterial({ color: idle });
    private readonly lamp = new THREE.Mesh(new THREE.OctahedronGeometry(.76), this.light);
    private readonly trim = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, .21, 8), this.light);
    private readonly base = new THREE.Mesh(
        new THREE.CylinderGeometry(1.08, 1.24, .45, 8),
        new THREE.MeshBasicMaterial({ color: 0x304156 })
    );
    private arrival?: number;
    private detail?: number;
    private pending?: AbortController;
    private core?: ShoreLantern.Core;
    private phase = 0;
    private disposed = false;

    constructor(dependencies: ShoreLantern.Dependencies) {
        this.dependencies = dependencies;
        this.models = new ThreeRigidModels(dependencies);
        this.root.position.set(lagoonLantern.x, 0, lagoonLantern.z);
        this.base.position.y = .225;
        this.trim.position.y = .55;
        this.lamp.position.y = 1.55;
        this.lamp.scale.y = 1.32;
        this.root.add(this.base, this.trim, this.lamp);
    }

    play(frame: PlayFrame, level: number, reduced: boolean) {
        if (this.disposed) {
            return;
        }
        const arrival = resolveLanternArrival(frame, this.arrival);
        if (arrival !== this.arrival) {
            this.dependencies.onLantern(arrival !== undefined);
            this.light.color.setHex(arrival === undefined ? idle : lit);
            this.arrival = arrival;
        }

        const levels = this.dependencies.files[beacon] ?? [];
        // Even the smallest model incurs a shader compilation stall on Low.
        const detail = level && levels.length ? Math.min(3 - level, levels.length - 1) : undefined;
        const duration = detail === undefined ? undefined : levels[detail].clipSeconds.Orbit;
        this.phase = reduced || arrival === undefined || !duration
            ? 0
            : Math.min(1, (frame.tick - arrival) / (60 * duration));
        this.core?.model.pose('Orbit', this.phase, this.tint);
        if (detail !== this.detail) {
            this.pending?.abort();
            this.detail = detail;
            if (detail === undefined || !duration) {
                this.pending = undefined;
                this.releaseOverBudgetCore(detail);
                return;
            }
            this.pending = new AbortController();
            void this.loadCore(detail, this.pending.signal);
        }
    }

    private get tint() {
        return this.arrival === undefined ? 0xffffff : 0xffb642;
    }

    private async loadCore(detail: number, signal: AbortSignal) {
        const { right: core } = await this.models.read(beacon, detail, signal);
        if (signal.aborted) {
            return;
        }
        this.pending = undefined;
        if (!core?.pose('Orbit', this.phase, this.tint)) {
            core?.dispose();
            this.releaseOverBudgetCore(detail);
            return;
        }
        this.core?.model.dispose();
        this.core = { model: core, detail };
        this.lamp.visible = false;
        core.root.position.y = .655;
        this.root.add(core.root);
        this.dependencies.redraw();
    }

    private releaseOverBudgetCore(detail: number | undefined) {
        // Higher indices are cheaper. A failed upgrade can keep the cheaper model.
        if (this.core && (detail === undefined || this.core.detail < detail)) {
            this.core.model.dispose();
            this.core = undefined;
            this.lamp.visible = true;
            this.dependencies.redraw();
        }
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        if (this.arrival !== undefined) {
            this.dependencies.onLantern(false);
        }
        this.pending?.abort();
        this.core?.model.dispose();
        this.root.removeFromParent();
        this.lamp.geometry.dispose();
        this.trim.geometry.dispose();
        this.base.geometry.dispose();
        this.light.dispose();
        this.base.material.dispose();
    }
}
