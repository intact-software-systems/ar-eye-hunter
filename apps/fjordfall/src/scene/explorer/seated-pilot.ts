import type { Explorer } from '../../controls/explorer/explorer.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';
import { ExplorerModel } from './explorer-model.ts';
import { pilotSeat } from './pilot-seat.ts';

export class SeatedPilot extends ExplorerModel {
    readonly vehicle: CreationMesh;
    private readonly seat: ReturnType<typeof pilotSeat>;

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
        this.scale.multiplyScalar(scale);
        this.pose(seconds, { walking: false, reduced, pilot: flying ? 'Fly' : 'Drive' });
    }
}
