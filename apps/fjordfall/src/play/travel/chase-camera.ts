import { coveWaterLevel } from '../../world/cove.ts';
import type { Participant } from '../participant.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import type { PlayFrame } from '../solo-play.ts';
import { eyeHeight, verticalFovDegrees } from '../visibility.ts';
import { chaseView, covePitch } from './compute-chase-offset.ts';

function chaseDistance(player: Participant, walkingDistance: number) {
    if (!player.thirdPerson) {
        return 0;
    }
    const driver = player.driver;
    if (driver) {
        const size = driver.travelSize ?? driver.box;
        const radius = Math.hypot(size.width, size.depth) / 2;
        const tangent = Math.tan(verticalFovDegrees * Math.PI / 360);
        const widthFit = radius / (Math.max(.25, player.aspect) * tangent * .9);
        if (driver.cart) {
            return Math.max(
                driver.cart.reach + 3,
                driver.bounds.height * 2 + driver.cart.reach,
                widthFit + driver.cart.reach
            );
        }
        return driver.item.abilities?.rideable
            ? Math.max(4, driver.bounds.height + 2, widthFit + radius)
            : Math.max(3, driver.bounds.height * 2 + 2, widthFit + radius);
    }
    return walkingDistance;
}

export function chaseCamera(player: Participant, space: PlaySpace, walkingDistance: number): PlayFrame['camera'] {
    const { x, z } = player.driver?.box ?? player.pedestrian;
    const riding = player.driver?.item.abilities?.rideable;
    const y = player.driver && riding
        ? player.driver.deck + eyeHeight
        : player.driver
        ? player.driver.elevation + (player.driver.travelSize?.clearance ?? 0) + player.driver.bounds.height +
            (player.driver.load?.bounds.height ?? 0) + 0.35
        : player.eyes.y;
    // A sideways nose points along the painted plane. Swing toward its face only in chase view.
    const nose = player.driver?.item.forward;
    const profile = nose === 1 ? -1 : nose === 3 ? 1 : 0;
    const shoulder = !player.driver || space.adventure ? Math.min(.16, player.aspect * .35) : 0;
    const desired = player.yaw + (profile ? profile * Math.PI / 5 : shoulder);
    const { yaw, offset } = chaseView({
        origin: { x, y, z },
        yaw: desired,
        distance: chaseDistance(player, walkingDistance),
        slope: .35,
        continuous: false,
        subject: player.driver,
        objects: space.objects,
        terrain: player.driver ? space.terrain : undefined
    });
    // Centre walkers for full-width gestures. Vehicles need room to see the road ahead.
    const aim = !player.driver || yaw !== desired ? yaw : profile ? yaw - profile * .08 : player.yaw + shoulder / 2;
    if (!offset) {
        return { x, y, z, yaw: player.yaw, pitch: player.pitch };
    }
    if (!space.terrain && player.driver?.floor === coveWaterLevel && player.driver.elevation < 0) {
        const centre = player.driver.elevation + player.driver.bounds.height / 2;
        const rise = y + offset * .35 - centre;
        const distance = Math.hypot(offset, rise);
        const pitch = covePitch({ x, z, yaw, distance, desired: -Math.atan2(rise, offset) });
        const reach = distance * Math.cos(pitch);
        return {
            x: x + Math.sin(yaw) * reach,
            z: z + Math.cos(yaw) * reach,
            y: centre - distance * Math.sin(pitch),
            heading: player.yaw,
            yaw,
            pitch: player.pitch + pitch
        };
    }
    const tilt = riding && player.driver
        ? Math.atan2(offset * .35 + (player.driver.bounds.height + eyeHeight) / 2, offset)
        : player.driver
        ? .45
        : .10;
    return {
        x: x + Math.sin(yaw) * offset,
        z: z + Math.cos(yaw) * offset,
        y: y + offset * 0.35,
        ...(aim !== player.yaw ? { heading: player.yaw } : {}),
        yaw: aim,
        pitch: player.pitch - tilt
    };
}
