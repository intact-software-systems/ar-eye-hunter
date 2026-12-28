import type { GameDefinition } from '../game-definition.ts';

export function isDeepBlue(game: GameDefinition | undefined) {
    return fantasyDestination(game) === 'The Deep Blue';
}

export function fantasyDestination(game: GameDefinition | undefined) {
    if (!game?.quest || game.teams || game.objectives.length < 2) {
        return;
    }
    const [pickup, goal, third, finish] = game.objectives;
    if (
        game.objectives.length >= 3 && pickup.kind === 'Checkpoint' && pickup.object === 'dusk-lamp' &&
        goal.kind === 'Checkpoint' && goal.object === 'dawn-lamp' && third.kind === 'Finish' &&
        third.object === 'heart-tree'
    ) {
        return 'The Enchanted Forest';
    }
    if (
        game.objectives.length >= 4 && pickup.kind === 'Collect' && pickup.object === 'gear' &&
        goal.kind === 'Collect' && goal.object === 'coil' && third.kind === 'Craft' && third.object === 'forge' &&
        finish.kind === 'Deliver' && finish.object === 'workshop'
    ) {
        return 'The Forgotten Valley';
    }

    if (pickup.kind !== 'Collect' || goal.kind !== 'Deliver' || pickup.item !== goal.item) {
        return;
    }
    if (pickup.object === 'family-raft' && goal.object === 'safe-haven') {
        return 'The Flooded Village';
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
