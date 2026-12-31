export const activityNames = { checkers: 'Checkers', hearts: 'Hearts', trivia: 'Trivia' };
export const courtCapacities = { checkers: 2, hearts: 4, trivia: 6 };

export function isNightCourt(activity: string | undefined, capacity: number): activity is keyof typeof courtCapacities {
    return typeof activity === 'string' && Object.hasOwn(courtCapacities, activity) &&
        capacity === courtCapacities[activity as keyof typeof courtCapacities];
}
