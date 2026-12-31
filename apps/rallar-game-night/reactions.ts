export const reactions = { cheer: '👏', love: '❤️', laugh: '😂', celebrate: '🎉' };
export type Reaction = keyof typeof reactions;
export function isReaction(value: unknown): value is Reaction {
    return typeof value === 'string' && Object.hasOwn(reactions, value);
}
