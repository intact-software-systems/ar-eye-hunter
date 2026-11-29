import type { RallarBlackBoxTestCommand } from '../rallar-black-box-test-contracts.ts';

/** The commands a composite command runs: a loop's, every parallel group's, or an inline recipe's; none otherwise. */
export function toNestedRecipeCommands(command: RallarBlackBoxTestCommand): readonly RallarBlackBoxTestCommand[] {
    if (command.kind === 'loop') {
        return command.commands;
    }
    if (command.kind === 'parallel') {
        return command.groups.flatMap((group) => group.commands);
    }
    if (command.kind === 'recipe.load' || command.kind === 'recipe.run') {
        return command.recipe?.commands ?? [];
    }
    return [];
}
