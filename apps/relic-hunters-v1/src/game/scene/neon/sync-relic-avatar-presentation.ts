import type { AvatarBundle, FirstPersonRig } from './relic-avatars.ts';

export interface RelicAvatarPresentationInput {
    readonly avatars: ReadonlyMap<string, Pick<AvatarBundle, 'feet' | 'label' | 'trail'>>;
    readonly firstPersonRig: FirstPersonRig;
    readonly firstPersonPlayerId: string | undefined;
}

export function syncRelicAvatarPresentation(input: RelicAvatarPresentationInput): void {
    for (const [playerId, avatar] of input.avatars) {
        const hidden = playerId === input.firstPersonPlayerId;
        avatar.feet.setEnabled(!hidden);
        avatar.label.setEnabled(!hidden);
        if (hidden) {
            avatar.trail.setEnabled(false);
        }
    }
    input.firstPersonRig.root.setEnabled(input.firstPersonPlayerId !== undefined);
}
