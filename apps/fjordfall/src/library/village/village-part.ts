export const villageParts = [
    'Wall',
    'Window',
    'Door',
    'Roof',
    'Chimney',
    'Waterwheel',
    'Lamp',
    'Seat',
    'Garden',
    'Path'
] as const;

export type VillagePart = typeof villageParts[number];
