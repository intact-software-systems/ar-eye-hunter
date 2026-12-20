import { activeGait, groundSpeed } from '../../abilities/travel/travel-design.ts';
import type { TravelForm } from '../../abilities/travel/vehicle-form.ts';
import type { Footprint } from '../../world/geometry/footprint.ts';
import { step, type Participant } from '../participant.ts';
import { touchesSolid, walkingFootprint } from '../physics/collision.ts';
import { canAdvance, clearLanding } from '../physics/travel-clearance.ts';
import type { PlayObject } from '../play-object.ts';
import type { PlayInput } from '../solo-play.ts';

export class VehicleMotion {
    speed = 0;
    private targetHeight?: number;

    transform(form: TravelForm) {
        this.targetHeight = form === 'Wings' ? 4 : 0;
    }

    lift(driver: PlayObject, manual: number, { space }: Participant.Motion) {
        if (manual) {
            this.targetHeight = undefined;
        }
        const distance = this.targetHeight === undefined ? manual * 6 * step : this.targetHeight - driver.altitude;
        const rise = Math.max(-6 * step, Math.min(6 * step, distance));
        const previous = driver.altitude;
        driver.altitude = Math.min(256, Math.max(0, previous + rise));
        const crane = space.inventions && driver.mobileHooks.length > 0;
        if (
            driver.load || crane
                ? !clearLanding(driver, space)
                : this.targetHeight !== undefined && !canAdvance(driver.box, driver, space)
        ) {
            driver.altitude = previous;
            this.targetHeight = undefined;
            return (
                driver.delivered
                    ? 'Move clear of the delivery.'
                    : driver.load
                    ? 'Make room for the load.'
                    : crane
                    ? 'Move clear before changing height.'
                    : 'Find a clear spot to change form.'
            );
        }
        if (driver.altitude === this.targetHeight) {
            this.targetHeight = undefined;
        }
    }

    cancelTransform() {
        this.targetHeight = undefined;
    }
    stop() {
        this.targetHeight = undefined;
        this.speed = 0;
    }
    drive(input: PlayInput, driver: PlayObject): Footprint {
        const limit = driver.flying ? driver.item.speed : groundSpeed(driver.item);
        const target = Math.max(-limit / 2, Math.min(limit, limit * input.move));
        const acceleration = (input.move === 0 ? 6 : this.speed * input.move < 0 ? 18 : 9) * driver.physics.grip /
            driver.physics.weight;
        this.speed += Math.sign(target - this.speed) * Math.min(Math.abs(target - this.speed), acceleration * step);
        const turn = Math.max(-1, Math.min(1, input.turn));
        const yaw = driver.box.yaw - 2 * step * turn * Math.sign(this.speed);
        const facing = driver.driveYaw(yaw);
        return {
            ...driver.box,
            yaw,
            x: driver.box.x - this.speed * step * Math.sin(facing),
            z: driver.box.z - this.speed * step * Math.cos(facing)
        };
    }
    accept(driver: PlayObject, from: Footprint, box: Footprint) { // Measure the accepted segment before an impact changes the sign of the speed.
        const design = driver.item.travelDesign;
        if ((design?.wheels || driver.paintedTyres || activeGait(driver.item)) && driver.altitude < .1) {
            driver.groundMetres += Math.sign(this.speed) * Math.hypot(box.x - from.x, box.z - from.z);
        }
        driver.box = box;
        if (driver.delivered && !touchesSolid(box, driver.delivered.box, true)) {
            driver.delivered = undefined;
        }
    }
    impact(player: Participant, driver: PlayObject, tick: number) {
        if (driver.material === 'Glass' && Math.abs(this.speed) > 6) {
            driver.broken = true;
            player.leaveSeat({ point: walkingFootprint(driver.box), floor: driver.floor });
            player.hint('Glass broke. Reset to repair it.', tick);
            return;
        }
        const enabled = driver.item.abilities?.enabled;
        const groundedFlyer = enabled?.includes('Fly') && driver.altitude < .1 && !enabled.includes('Drive');
        this.speed = groundedFlyer ? 0 : -this.speed * driver.physics.restitution || 0;
    }
}
