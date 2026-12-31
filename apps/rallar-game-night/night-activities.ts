import { publicDescription as hearts } from '../rallar-cards/public-description.ts';
import { publicDescription as trivia } from '../rallar-party/public-description.ts';
import { publicDescription as checkers } from '../rallar-table/public-description.ts';

export const activityNames = { [checkers.id]: checkers.name, [hearts.id]: hearts.name, [trivia.id]: trivia.name };
export const courtCapacities = { [checkers.id]: 2, [hearts.id]: hearts.capacity, [trivia.id]: trivia.capacity };

export function isNightCourt(activity: string | undefined, capacity: number): activity is keyof typeof courtCapacities {
    return typeof activity === 'string' && Object.hasOwn(courtCapacities, activity) &&
        capacity === courtCapacities[activity as keyof typeof courtCapacities];
}
