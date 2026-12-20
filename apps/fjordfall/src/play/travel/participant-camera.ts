import {
    Euler,
    Quaternion,
    Vector3
} from 'three';

import { isTravelControl } from '../../abilities/ability.ts';
import { nearestInteraction, nearestVisible } from '../nearest-interaction.ts';
import type { Participant } from '../participant.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import type { PlayObject } from '../play-object.ts';
import type { PlayFrame } from '../solo-play.ts';
import {
    axes,
    corners,
    eyeHeight,
    frustum,
    verticalFovDegrees
} from '../visibility.ts';
import { computeChaseOffset } from './compute-chase-offset.ts';
import { gardenPath } from './garden-path.ts';
import { mountedView } from './mounted-view.ts';
import { workshopView } from './workshop-view.ts';

export const walkingDistance = 4;

function rideCorners(player: Participant, ride: PlayObject) {
    const size = ride.travelSize;
    const bounds = size ? { ...ride.bounds, ...size, y: size.height / 2 } : ride.bounds;
    return corners(axes(ride, bounds, player.eyes), ride.box.yaw);
}

export function arrivalSubject(player: Participant, space: PlaySpace, target?: PlayObject) {
    if (target) {
        return player.framing?.subject === target || target.item.abilities?.enabled.some(isTravelControl)
            ? target
            : undefined;
    }
    if (space.objects.length === 1) {
        return nearestVisible({
            player: player.eyes,
            view: player,
            space,
            eligible: (object) => !object.item.rules.length
        });
    }
}

export function frameArrival(player: Participant, space: PlaySpace) {
    if (player.thirdPerson) {
        return;
    }
    const ride = arrivalSubject(player, space, nearestInteraction(player.eyes, player, space));
    if (!ride) {
        return;
    }
    const points = rideCorners(player, ride);
    if (frustum(player).some((plane) => points.some((point) => plane(point) < 0))) {
        player.framing = { kind: 'Arrival', subject: ride };
        player.thirdPerson = true;
    }
}

// Retreat along the sight line until even the near corners clear all four screen edges.
function parkedCamera(player: Participant, ride: PlayObject, space: PlaySpace) {
    const origin = player.eyes;
    const { yaw, aspect } = player;
    const pitch = Math.max(-1.3, Math.min(.8, player.pitch - .68));
    const points = rideCorners(player, ride);
    const inverse = new Quaternion().setFromEuler(new Euler(pitch, yaw, 0, 'YXZ')).invert();
    const vertical = .85 * Math.tan(verticalFovDegrees * Math.PI / 360);
    const horizontal = vertical * Math.max(.25, aspect);
    let distance = walkingDistance;
    // On a sideways car the wings reach towards the camera. Reserve their
    // span across the road too, so the route stays visible past the body.
    if (ride.item.forward % 2 && ride.item.travelDesign?.wings && ride.travelSize) {
        const wingSpan = ride.travelSize.depth - ride.box.depth;
        // Allow the same distance again vertically for the path beyond the car.
        const span = ride.box.width + wingSpan;
        distance = Math.max(distance, span / (2 * horizontal), span / vertical);
    }
    for (const point of points) {
        const { x, y, z } = new Vector3(point.x, point.y, point.z).applyQuaternion(inverse);
        distance = Math.max(distance, z + Math.abs(x) / horizontal, z + Math.abs(y) / vertical);
    }
    const slope = -Math.tan(pitch);
    const offset = computeChaseOffset({
        origin,
        yaw,
        slope,
        distance: distance * Math.cos(pitch),
        subject: undefined,
        objects: space.objects,
        terrain: space.terrain,
        continuous: true
    });
    if (offset < .75) {
        return { ...origin, yaw, pitch: player.pitch };
    }
    return {
        x: origin.x + Math.sin(yaw) * offset,
        z: origin.z + Math.cos(yaw) * offset,
        y: origin.y + slope * offset,
        pitch,
        yaw
    };
}

function chaseDistance(player: Participant) {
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

export function participantCamera(player: Participant, space: PlaySpace, tick: number): PlayFrame['camera'] {
    const { x, z } = player.driver?.box ?? player.pedestrian;
    if (gardenPath(player, space)) {
        return { x, z, y: 4 - player.eyes.y, yaw: player.yaw, pitch: -player.pitch, roll: Math.PI };
    }
    if (player.thirdPerson && player.framing) {
        return parkedCamera(player, player.framing.subject, space);
    }
    const workshop = workshopView(player, space);
    if (workshop) {
        return workshop;
    }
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
    const yaw = player.yaw + (profile ? profile * Math.PI / 5 : shoulder);
    // Centre walkers for full-width gestures. Vehicles need room to see the road ahead.
    const aim = !player.driver ? yaw : profile ? yaw - profile * .08 : player.yaw + shoulder / 2;
    const offset = computeChaseOffset({
        origin: { x, y, z },
        yaw,
        distance: chaseDistance(player),
        slope: .35,
        continuous: false,
        subject: player.driver,
        objects: space.objects,
        terrain: undefined
    });
    if (player.mounted && player.driver?.mount && player.driver.item.camera) {
        return mountedView(player.driver, tick);
    }
    if (!offset) {
        return { x, y, z, yaw: player.yaw, pitch: player.pitch };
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
