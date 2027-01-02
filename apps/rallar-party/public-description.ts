export const publicDescription = {
    id: 'trivia',
    name: 'Trivia',
    capacity: 6,
    minimumPlayers: 2,
    objective: 'Score one point for each correct answer. The highest score wins.'
} as const;

export const triviaRoom = {
    scope: { applicationId: 'rallar-party', workspaceId: 'default' },
    /** Names the rules and the questions by which every page replays a quiz. A change of either needs a new version. */
    rulesId: publicDescription.id + '.v2'
} as const;

export const publicArtwork = '/trivia.webp';

export const beaconDescription = {
    id: 'beacon-dash',
    name: 'Beacon Dash',
    capacity: 6,
    minimumPlayers: 2,
    objective: 'Race to light the coast by typing words in English, Norwegian or Japanese.',
    /** Names the words of every course. */
    packVersion: 'coast-1'
} as const;

export const beaconArtwork = '/beacon-dash.svg';

/** Where Beacon Dash keeps its rooms. */
export const beaconScope = { applicationId: 'rallar-party-beacon', workspaceId: 'default' };

export const beaconCourses = ['en', 'nb', 'ja-romaji', 'ja-kana'] as const;
export type BeaconCourse = typeof beaconCourses[number];

export function isBeaconCourse(value: string): value is BeaconCourse {
    return beaconCourses.some((course) => course === value);
}

export const courseNames = {
    en: 'English',
    nb: 'Norsk bokmål',
    'ja-romaji': '日本語 · Rōmaji',
    'ja-kana': '日本語 · かな'
};

export function beaconActivity(course: BeaconCourse) {
    return `${beaconDescription.id}-${course}` as const;
}

/**
 * Names the rules, the course and the words of a race, in its move list and in the event's policy.
 * Pages that differ in one of them do not play together.
 */
export function beaconRulesId(course: BeaconCourse) {
    return `${beaconDescription.id}.v2.${course}.${beaconDescription.packVersion}`;
}
