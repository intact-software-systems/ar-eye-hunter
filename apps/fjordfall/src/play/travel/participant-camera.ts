import {
    Euler,
    Quaternion,
    Vector3
} from 'three';

import { isTravelControl } from '../../abilities/ability.ts';
import { BLOCK_SIZE } from '../../drawing/extrusion.ts';
import { samplePartPose } from '../../parts/follow-turns.ts';
import { projectedRadius } from '../../world/geometry/footprint.ts';
import { nearestInteraction, nearestVisible } from '../nearest-interaction.ts';
import { step, type Participant } from '../participant.ts';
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

export const walkingDistance = 4;

function rideCorners(player: Participant, ride: PlayObject) {
    const size = ride.travelSize;
    const bounds = size ? { ...ride.bounds, ...size, y: size.height / 2 } : ride.bounds;
    return corners(axes(ride, bounds, player.eyes), ride.box.yaw);
}

export function arrivalSubject(player: Participant, space: PlaySpace, target?: PlayObject) {
    if (target) {
        return target.item.abilities?.enabled.some(isTravelControl) ? target : undefined;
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
        player.arrivalSubject = ride;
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

// Ease back from the bank far enough to include the drawing on a portrait screen.
// Let the walker take control as soon as they leave the approach or turn away.
function workshopView(player: Participant, space: PlaySpace): PlayFrame['camera'] | undefined {
    const { x, z, y } = player.eyes;
    const { yaw, pitch, aspect } = player;
    if (player.driver || player.held || player.thirdPerson || aspect >= .8 || z <= 5 || z >= 15) {
        return;
    }
    const village = space.terrain?.seed === 174 && space.terrain.landscape === 'Fjordfall' &&
        space.objects.some((o) => o.item.id === 'market' || o.item.id === 'doorstep');
    const mill = space.terrain?.seed === 715 && space.objects.some((o) => o.item.id === 'wheel');
    if (!village && !mill) {
        return;
    }
    const offPath = mill ? Math.max(0, Math.abs(x) - 1) : x;
    const approach = Math.max(0, 1 - Math.hypot(offPath, z - 10) / 5) * Math.max(0, Math.cos(yaw));
    const width = Math.min(1, (.8 - aspect) / .32);
    const slope = village ? .85 : .5;
    // A visitor spawns beside the host. Centre both views on the gap between
    // the rotor's left edge and the wheel without changing walking direction.
    const rotor = mill && space.objects.find((object) => object.item.id === 'invention')?.box;
    const extra = rotor ? Math.max(0, Math.min(2, -rotor.x + projectedRadius(rotor, 0) - 1.4)) : 0;
    const distance = village ? 4 : 3 + extra * 2.1;
    const retreat = mill ? yaw - Math.atan2(x + extra * .32, distance) : yaw;
    const offset = computeChaseOffset({
        origin: player.eyes,
        yaw: retreat,
        distance: distance * approach * width,
        slope,
        continuous: true,
        subject: undefined,
        objects: space.objects,
        terrain: space.terrain
    });
    return {
        x: x + Math.sin(retreat) * offset,
        y: y + offset * slope,
        z: z + Math.cos(retreat) * offset,
        pitch: Math.max(-1.45, pitch - offset * (village ? .03 : .025)),
        yaw
    };
}

export function participantCamera(player: Participant, space: PlaySpace, tick: number): PlayFrame['camera'] {
    const { x, z } = player.driver?.box ?? player.pedestrian;
    if (gardenPath(player, space)) {
        return { x, z, y: 4 - player.eyes.y, yaw: player.yaw, pitch: -player.pitch, roll: Math.PI };
    }
    if (player.arrivalSubject) {
        return parkedCamera(player, player.arrivalSubject, space);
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
    const camera = player.mounted && player.driver?.mount && player.driver.item.camera
        ? mountedView(player.driver, tick)
        : undefined;
    const tilt = riding && player.driver && offset
        ? Math.atan2(offset * .35 + (player.driver.bounds.height + eyeHeight) / 2, offset)
        : offset
        ? player.driver ? .45 : .10
        : 0;
    return camera ??
        {
            x: x + Math.sin(yaw) * offset,
            z: z + Math.cos(yaw) * offset,
            y: y + offset * 0.35,
            ...(offset && aim !== player.yaw ? { heading: player.yaw } : {}),
            yaw: offset ? aim : player.yaw,
            pitch: player.pitch - tilt
        };
}
function mountedView(driver: PlayObject, tick: number): PlayFrame['camera'] {
    const camera = driver.item.camera!;
    const radians = Math.PI / 180;
    const position = new Vector3().fromArray(driver.mount!);
    const orientation = new Quaternion().setFromEuler(
        new Euler(camera.pitch * radians, camera.yaw * radians, 0, 'YXZ')
    );
    for (const anchor of driver.cameraTracks) {
        const start = driver.animations.get(anchor.part.id);
        const elapsed = start === undefined ? undefined : (tick - start) * step;
        const pose = samplePartPose({
            part: anchor.part,
            elapsed,
            turnDegrees: driver.turn?.degrees,
            springs: driver.turn?.springs
        });
        const pivot = new Vector3().fromArray(anchor.pivot);
        const [x, y, z] = pose.rotation;
        const turn = new Quaternion().setFromEuler(new Euler(x * radians, y * radians, z * radians));
        position.sub(pivot).multiplyScalar(pose.scale).applyQuaternion(turn).add(pivot).addScaledVector(
            new Vector3(...pose.translation),
            BLOCK_SIZE * (driver.item.scale ?? 1)
        );
        orientation.premultiply(turn);
    }
    const parent = new Quaternion().setFromEuler(new Euler(0, driver.modelYaw(driver.box.yaw), 0));
    position.applyQuaternion(parent);
    const angles = new Euler().setFromQuaternion(orientation.premultiply(parent), 'YXZ');
    return {
        x: driver.box.x + position.x,
        z: driver.box.z + position.z,
        y: driver.elevation + (driver.travelSize?.clearance ?? 0) + position.y,
        yaw: angles.y,
        pitch: angles.x
    };
}
