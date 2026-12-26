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
    'Path',
    'Arch',
    'Balcony',
    'Turret'
] as const;

export type VillagePart = typeof villageParts[number];

export const villageUses = [
    'None',
    'Seat',
    'Shelter',
    'Crossing',
    'Light',
    'Garden',
    'Fountain',
    'Playground',
    'Café'
] as const;
