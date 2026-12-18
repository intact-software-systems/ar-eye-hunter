import { rainBloom } from '../../games/rain-garden.ts';
import type { PlayFrame } from '../../play/solo-play.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { supportAt, terrainCell } from '../../terrain/voxel-world.ts';
import { EffectMarks } from '../world-effect/effect-marks.ts';
import type { WildlifeModel } from './wildlife-model.ts';

const shelter = rainBloom.x + 1.5;
const path = rainBloom.z - .5;

export function clearTrail(terrain: Terrain) {
    for (let x = Math.floor(shelter); x < 0; x++) {
        const point = { x, z: Math.floor(path) };
        if (
            supportAt({ world: terrain, point, feet: 0 }) !== 0 ||
            terrainCell(terrain, { ...point, y: -1 }) === 'Water'
        ) {
            return false;
        }
    }
    return true;
}

interface Visit {
    readonly frame: PlayFrame;
    readonly gardenRain?: boolean;
    readonly reduced: boolean;
}

// Keep the tracks legible from either end of the path, even with motion disabled.
export class RabbitTrail extends EffectMarks {
    private x = -1.5;
    private tick?: number;

    constructor() {
        super(36);
        this.name = 'Paw prints';
        this.count = 0;
        for (let i = 0; i < 9; i++) {
            const x = -.6 - i;
            const z = path + (i % 2 ? .17 : -.17);
            this.dot(0x894328, [x, .015, z], [.15, .018, .14]);
            for (const toe of [-1, 0, 1]) {
                this.dot(0x73311d, [x - .23 + Math.abs(toe) * .05, .015, z + toe * .13], [.065, .018, .055]);
            }
        }
        this.finish();
    }

    lead(rabbit: WildlifeModel, { frame, gardenRain: raining, reduced }: Visit) {
        const lead = Math.abs(frame.camera.z - path) < 3 ? 2.5 : 1.5;
        const target = raining ? shelter : Math.max(shelter, Math.min(0, Math.floor(frame.camera.x)) - lead);
        const gap = this.tick === undefined ? Infinity : frame.tick - this.tick;
        this.tick = frame.tick;
        const speed = raining ? 4 : 3;
        const stride = reduced || gap < 0 || gap > 30 ? Infinity : speed * gap / 60;
        const direction = Math.sign(target - this.x);
        this.x += direction * Math.min(stride, Math.abs(target - this.x));
        const lift = reduced ? 0 : .32 * Math.abs(Math.sin(Math.PI * (this.x - shelter)));
        const resting = this.x === shelter && raining;
        rabbit.show(true);
        rabbit.position.set(this.x, lift, path);
        rabbit.rotation.set(-lift * .6, resting || direction > 0 ? 1.1 : -1.2, 0, 'YXZ');
        rabbit.scale.set(1.35, resting ? 1 : 1.35, 1.35);
        rabbit.flex.value = -lift;
    }
}
