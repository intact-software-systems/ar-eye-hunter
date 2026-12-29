export const discoveryAliases = [
    'Badger',
    'Bear',
    'Crane',
    'Deer',
    'Dolphin',
    'Eagle',
    'Falcon',
    'Fox',
    'Heron',
    'Koala',
    'Lynx',
    'Otter',
    'Owl',
    'Panda',
    'Seal',
    'Wolf'
] as const;
export type DiscoveryAlias = typeof discoveryAliases[number];
