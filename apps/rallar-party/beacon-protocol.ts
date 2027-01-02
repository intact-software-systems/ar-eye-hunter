import type { Group } from '@shared/api/group-types.ts';

import { beaconActivity, beaconCourses, type BeaconCourse } from './public-description.ts';

/** The public names of the players, by seat. */
export const beaconAliases = ['Alba', 'Dawn', 'Echo', 'Finn', 'Luna', 'Reef'] as const;

export function beaconRoomName(course: BeaconCourse) {
    return 'Beacon Dash · ' + course;
}

/** An event's court names its course by its activity, every other room by its name. */
export function resolveBeaconCourse(
    { displayName, eventRoom }: Pick<Group, 'displayName' | 'eventRoom'>
): BeaconCourse | undefined {
    return beaconCourses.find((course) =>
        eventRoom
            ? eventRoom.destination?.activity === beaconActivity(course)
            : displayName === beaconRoomName(course)
    );
}
