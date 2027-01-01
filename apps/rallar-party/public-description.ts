import type { BeaconCourse } from './beacon-course.ts';

export const publicDescription = {
    id: 'trivia',
    name: 'Trivia',
    capacity: 6,
    objective: 'Score one point for each correct answer. The highest score wins.'
} as const;

export const publicArtwork = '/trivia.webp';

export const beaconDescription = {
    id: 'beacon-dash',
    name: 'Beacon Dash',
    capacity: 6,
    objective: 'Race to light the coast by typing words in English, Norwegian or Japanese.'
} as const;

export const beaconArtwork = '/beacon-dash.svg';

export function beaconActivity(course: BeaconCourse) {
    return `${beaconDescription.id}-${course}` as const;
}
