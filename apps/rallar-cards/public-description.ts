export const publicDescription = {
    id: 'hearts',
    name: 'Hearts',
    capacity: 4,
    objective: 'Avoid hearts and the queen of spades. Once any score reaches 100, the lowest score wins.'
} as const;

export const cardsScope = { applicationId: 'rallar-cards', workspaceId: 'default' } as const;

/** Names the rules by which every page replays a match. A change of them needs a new version. */
export const heartsRulesId = publicDescription.id + '.v3';

export const publicArtwork = '/hearts.webp';
