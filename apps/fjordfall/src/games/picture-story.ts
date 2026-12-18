import type { FjordWorld } from '../world/fjord-world.ts';
import type { Objective } from './game-definition.ts';

export const storyIdeas = {
    Delivery: ['Helper', 'Parcel', 'Destination'],
    'Treasure hunt': ['Guardian', 'Key', 'Treasure']
} as const;
export interface StoryCards {
    readonly theme: keyof typeof storyIdeas;
    readonly ids: readonly string[];
    readonly order: readonly number[];
}
export function pictureStory(world: FjordWorld, { theme, ids, order }: StoryCards): FjordWorld | string {
    const roles = storyIdeas[theme];
    const cast = ids.map((id) => world.objects.find((item) => item.id === id));
    for (const [i, role] of roles.entries()) {
        if (!cast[i]) {
            return 'Choose a drawing for ' + role + '.';
        }
    }
    if (new Set(ids).size !== 3) {
        return 'Choose a different drawing for each card.';
    }
    if (order.indexOf(2) < order.indexOf(1)) {
        return 'Move ' + roles[1] + ' before ' + roles[2] + '.';
    }
    if (order.indexOf(2) < order.indexOf(0)) {
        return 'Move ' + roles[0] + ' before ' + roles[2] + '.';
    }
    const item = cast[1]!.name.trim() || roles[1];
    const objectives = order.map((index): Objective => ({
        object: ids[index],
        kind: index === 0 ? 'Checkpoint' : index === 1 ? 'Collect' : 'Deliver',
        item: index === 0 ? '' : item,
        points: 0,
        dialogue: index === 0
            ? 'Can you find ' + item + '?'
            : index === 1
            ? 'Take me to ' + cast[2]!.name + '.'
            : 'Bring ' + item + ' here.'
    }));
    return {
        ...world,
        game: {
            instructions: theme,
            quest: true,
            seconds: 0,
            goal: 0,
            teams: false,
            spawn: world.game?.spawn ?? { x: 0, z: 10 },
            objectives
        }
    };
}
