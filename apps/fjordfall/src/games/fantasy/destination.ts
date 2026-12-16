import type { GameDefinition } from '../game-definition.ts';

export function isDeepBlue(game: GameDefinition | undefined) {
    if (!game?.diving || !game.quest || game.teams) {
        return false;
    }
    const [pearl, bell] = game.objectives;
    return pearl?.kind === 'Collect' && pearl.object === 'pearl' &&
        bell?.kind === 'Deliver' && bell.object === 'bell';
}
