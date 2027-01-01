import * as Cards from '../rallar-cards/public-description.ts';
import { beaconCourses, courseNames } from '../rallar-party/beacon-course.ts';
import * as Party from '../rallar-party/public-description.ts';
import * as Table from '../rallar-table/public-description.ts';

export const typingActivities = beaconCourses.map(Party.beaconActivity);
export const activityNames: Readonly<Record<string, string>> = {
    ...Object.fromEntries(
        beaconCourses.map((
            course
        ) => [Party.beaconActivity(course), Party.beaconDescription.name + ' · ' + courseNames[course]])
    ),
    [Table.publicDescription.id]: Table.publicDescription.name,
    [Cards.publicDescription.id]: Cards.publicDescription.name,
    [Party.publicDescription.id]: Party.publicDescription.name
};
export const courtCapacities = {
    [Table.publicDescription.id]: 2,
    [Cards.publicDescription.id]: Cards.publicDescription.capacity,
    [Party.publicDescription.id]: Party.publicDescription.capacity
};

export function isTypingCourt(
    activity: string | undefined,
    capacity: number
): activity is ReturnType<typeof Party.beaconActivity> {
    return typingActivities.some((id) => id === activity) &&
        capacity === Party.beaconDescription.capacity;
}

export function isNightCourt(
    activity: string | undefined,
    capacity: number
): activity is keyof typeof courtCapacities | ReturnType<typeof Party.beaconActivity> {
    return isTypingCourt(activity, capacity) ||
        typeof activity === 'string' && Object.hasOwn(courtCapacities, activity) &&
            capacity === courtCapacities[activity as keyof typeof courtCapacities];
}
