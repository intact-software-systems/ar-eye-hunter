import type { PlayObject } from '../play-object.ts';
import type { Camera } from '../solo-play.ts';

export class MachineTrial {
    private readonly source: PlayObject;
    private parcel?: PlayObject;
    private readonly activation: string[] = [];
    private firstPulse = false;
    private movement = '';
    private gripResult = '';
    private obstacle = '';

    constructor(source: PlayObject) {
        this.source = source;
    }

    detect(sensor: PlayObject, cargo: PlayObject) {
        if (sensor === this.source) {
            if (!this.parcel) {
                this.firstPulse = true;
                this.parcel = cargo;
            }
        }
    }

    endPulse(sensor: PlayObject) {
        if (sensor === this.source) {
            this.firstPulse = false;
        }
    }

    switchPart(sensor: PlayObject, target: PlayObject, running: boolean) {
        if (sensor === this.source && this.firstPulse) {
            this.activation.push(
                target === sensor
                    ? running ? '▶ Start' : '■ Stop'
                    : target.item.name + (running ? ' on' : ' off')
            );
        }
    }

    convey(machine: PlayObject, cargo: PlayObject) {
        if (this.parcel === cargo) {
            this.movement = (machine === this.source ? '➜ Move ' : machine.item.name + ' moved ') + cargo.item.name;
            this.obstacle = '';
        }
    }

    grip(machine: PlayObject, cargo: PlayObject) {
        if (this.parcel === cargo) {
            this.obstacle = '';
            this.gripResult = machine.item.name + ' gripped ' + cargo.item.name;
        }
    }

    missedGrip(machine: PlayObject, touching: boolean) {
        if (touching && this.parcel?.item.cargo === 'Push') {
            this.gripResult = machine.item.name + ' needs Lift cargo';
        }
    }

    get trackedParcel() {
        return this.parcel;
    }

    block(cargo: PlayObject, obstacle: string) {
        if (this.parcel === cargo) {
            this.obstacle = cargo.item.name + ' blocked by ' + obstacle;
        }
    }

    describe() {
        const name = this.source.item.name;
        if (!this.parcel) {
            return name + ' · Waiting for cargo contact';
        }
        const detection = name + ' · ◉ Detect ' + this.parcel.item.name;
        return [detection, ...this.activation, this.movement, this.gripResult, this.obstacle].filter(Boolean).join(
            ' → '
        );
    }

    computeCamera(aspect: number): Camera {
        const target = this.parcel ?? this.source;
        const distance = Math.max(4, (2 + target.box.width / 2) / Math.max(.25, aspect), target.bounds.height);
        return {
            x: target.box.x,
            y: target.bottom + target.bounds.height / 2 + distance * .65,
            z: target.box.z + distance,
            yaw: 0,
            pitch: -.43
        };
    }
}
