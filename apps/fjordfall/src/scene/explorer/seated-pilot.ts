import * as THREE from 'three';
import type { Explorer } from '../../controls/explorer/explorer.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';
import { ExplorerModel } from './explorer-model.ts';
import { pilotSeat } from './pilot-seat.ts';

export class SeatedPilot extends ExplorerModel {
    readonly vehicle: CreationMesh;
    private readonly seat: ReturnType<typeof pilotSeat>;

    private yaw?: number;
    private lastTime = 0;
    private bank = 0;
    private height = 0;
    private bump = 0;
    constructor(design: Explorer, vehicle: CreationMesh) {
        super(design);
        this.vehicle = vehicle;
        this.seat = pilotSeat(vehicle);
        this.visible = !!this.seat;
    }

    sit(seconds: number, reduced: boolean, flying: boolean) {
        if (!this.seat) {
            return;
        }
        // The avatar layer lives in world space. Follow the supporting piece
        // after its animation has advanced, before Three updates the scene.
        const { parent, position, scale } = this.seat;
        parent.updateWorldMatrix(true, false);
        parent.matrixWorld.decompose(this.position, this.quaternion, this.scale);
        this.position.copy(position).applyMatrix4(parent.matrixWorld);
        this.rotateY(this.vehicle.item.forward * Math.PI / 2);
        const yaw = this.vehicle.root.rotation.y;
        const dt = seconds - this.lastTime;
        if (reduced || dt < 0 || dt > .3 || this.yaw === undefined) {
            this.bank = 0;
            this.bump = 0;
        }
        else if (dt > 0) {
            const turn = yaw - this.yaw;
            const rate = Math.atan2(Math.sin(turn), Math.cos(turn)) / dt;
            const target = THREE.MathUtils.clamp(.1 * rate, -.18, .18);
            this.bank += (target - this.bank) * (1 - Math.exp(-dt * 9));
            const rise = this.position.y - this.height;
            this.bump = THREE.MathUtils.clamp(this.bump * Math.exp(-dt * 8) - rise * .45, -.13, .13);
        }
        this.lastTime = seconds;
        this.yaw = yaw;
        this.height = this.position.y;
        this.rotateX(this.bump);
        this.rotateZ(this.bank);
        this.scale.multiplyScalar(scale);
        this.pose(seconds, {
            walking: false,
            reduced,
            pilot: flying ? 'Fly' : 'Drive',
            grip: this.vehicle.item.pilotFit?.grip
        });
    }
}
