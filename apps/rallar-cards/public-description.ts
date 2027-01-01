export const publicDescription = {
    id: 'hearts',
    name: 'Hearts',
    capacity: 4,
    objective: 'Avoid hearts and the queen of spades. Once any score reaches 100, the lowest score wins.'
} as const;

export const publicArtwork = '/hearts.webp';

export const heartsCourt = {
    id: publicDescription.id,
    name: publicDescription.name,
    capacity: publicDescription.capacity,
    app: 'Cards',
    description: 'Four players. Each player opens their own hand in Cards.',
    resultReady: 'the match in Cards is finished'
} as const;
