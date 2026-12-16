import type { GameDefinition } from '../game-definition.ts';

export function isDeepBlue(game: GameDefinition | undefined) {
    return fantasyDestination(game) === 'The Deep Blue';
}

export function fantasyDestination(game: GameDefinition | undefined) {
    if (!game?.quest || game.teams || game.objectives.length !== 2) {
        return;
    }
    const [pickup, goal] = game.objectives;
    if (pickup.kind !== 'Collect' || goal.kind !== 'Deliver' || pickup.item !== goal.item) {
        return;
    }
    if (game.diving && pickup.object === 'pearl' && goal.object === 'bell') {
        return 'The Deep Blue';
    }
    if (pickup.object === 'star' && goal.object === 'crown') {
        return 'Cloud Kingdom';
    }
    if (pickup.object === 'ember' && goal.object === 'dragon') {
        return 'Dragon Island';
    }
}
