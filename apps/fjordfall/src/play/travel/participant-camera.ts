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
    frustum,
    verticalFovDegrees
} from '../visibility.ts';
import { chaseCamera } from './chase-camera.ts';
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

function subjectCorners(player: Participant, ride: PlayObject, space: PlaySpace) {
    const group = ride.item.group;
    return group
        ? space.objects.filter((part) => part.item.group === group).flatMap((part) => rideCorners(player, part))
        : rideCorners(player, ride);
}

export function arrivalSubject(player: Participant, space: PlaySpace, target?: PlayObject) {
    const framed = player.framing?.subject;
    if (target && target === framed) {
        return target;
    }
    // A different interaction prompt should not displace a visible creation on arrival.
    if (target && player.framing?.kind !== 'Arrival') {
        return target.item.abilities?.enabled.some(isTravelControl) ? target : undefined;
    }
    const group = space.objects[0]?.item.group;
    if (framed || space.objects.length === 1 || (group && space.objects.every((part) => part.item.group === group))) {
        return nearestVisible({
            player: player.eyes,
            view: player,
            space,
            eligible: (object) => framed ? object === framed : !object.item.rules.length
        });
    }
}

export function frameArrival(player: Participant, space: PlaySpace, subject?: PlayObject) {
    if (player.thirdPerson) {
        return;
    }
    const ride = subject ?? arrivalSubject(player, space, nearestInteraction(player.eyes, player, space));
    if (!ride) {
        return;
    }
    const points = subjectCorners(player, ride, space);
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
    const points = subjectCorners(player, ride, space);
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
    if (player.mounted && player.driver?.mount && player.driver.item.camera) {
        return mountedView(player.driver, tick);
    }
    return chaseCamera(player, space, walkingDistance);
}
