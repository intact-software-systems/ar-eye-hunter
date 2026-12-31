export const ports = [
    { name: 'Anchor Bay', letter: 'A', minimum: 3 },
    { name: 'Eel Point', letter: 'E', minimum: 3 },
    { name: 'Otter Key', letter: 'O', minimum: 3 },
    { name: 'Atlas Sound', letter: 'A', minimum: 4 },
    { name: 'Emerald Pier', letter: 'E', minimum: 4 },
    { name: 'Old Quay', letter: 'O', minimum: 4 }
] as const;

// Every eight-letter cargo admits a 3, 4, 5 and 6 letter delivery with its port vowel.
export const cargo = [
    ['ANCHORLT', 'SAILORNT', 'MARINEST', 'TRAVELWF', 'BEACONST', 'HARBORDS'],
    ['BREEZEFS', 'FENDERST', 'PEBBLELS', 'HELMETSR', 'VESSELLT', 'ISLETSNR'],
    ['CORALSNT', 'VOYAGERP', 'DOCKERST', 'STORMSAP', 'SHORESWT', 'BOATERST']
] as const;

// Independently selected English words for this voyage. The vocabulary is part of rules version 1.
export const vocabulary = [
    'AIR',
    'ANT',
    'ARC',
    'ART',
    'ASH',
    'BAR',
    'BAT',
    'BEE',
    'CAN',
    'CAT',
    'COD',
    'EAR',
    'EEL',
    'END',
    'ERA',
    'FEE',
    'HAT',
    'LEA',
    'LET',
    'MAN',
    'MAT',
    'NET',
    'OAR',
    'OAT',
    'ORB',
    'ORE',
    'POT',
    'RAT',
    'RED',
    'ROD',
    'ROE',
    'ROT',
    'ROW',
    'SEA',
    'SET',
    'TAR',
    'TEA',
    'TEN',
    'TIE',
    'TON',
    'TOP',
    'WAR',
    'ARCH',
    'BELL',
    'BOAR',
    'BOAT',
    'CANE',
    'CART',
    'CAST',
    'COAL',
    'COAT',
    'CORD',
    'CORE',
    'CORK',
    'DOCK',
    'EAST',
    'EELS',
    'HELM',
    'ISLE',
    'LATE',
    'LEAF',
    'LENS',
    'LINE',
    'LOST',
    'MAIN',
    'MAST',
    'MATE',
    'NEST',
    'OARS',
    'OATS',
    'ORCA',
    'PORT',
    'POST',
    'RAFT',
    'RAIN',
    'REEF',
    'REED',
    'REST',
    'ROAD',
    'ROCK',
    'ROPE',
    'ROSE',
    'SAIL',
    'SALT',
    'SHOE',
    'SHOT',
    'SOAR',
    'SORT',
    'STAR',
    'STEM',
    'STOP',
    'TALE',
    'TREE',
    'ALERT',
    'BELLS',
    'BOARD',
    'BOATS',
    'CANOE',
    'CHART',
    'COAST',
    'CORAL',
    'DOCKS',
    'GROVE',
    'HORSE',
    'INLET',
    'ISLET',
    'LEVEL',
    'LINER',
    'OCEAN',
    'ORCAS',
    'OTTER',
    'PORTS',
    'REEDS',
    'REEFS',
    'ROACH',
    'ROADS',
    'ROCKS',
    'SHORE',
    'SIREN',
    'SMELT',
    'SOLAR',
    'STEAM',
    'STORM',
    'TOWER',
    'TRAIL',
    'TRAIN',
    'WATER',
    'ANCHOR',
    'BEACON',
    'BOATER',
    'BREEZE',
    'CORALS',
    'DOCKER',
    'FENDER',
    'HARBOR',
    'HELMET',
    'ISLETS',
    'MARINE',
    'PEBBLE',
    'SAILOR',
    'SHORES',
    'STORMS',
    'TRAVEL',
    'VESSEL',
    'VOYAGE'
];
const manifest = new Set(vocabulary);

export function toCargoWord(text: string) {
    const letters = text.trim();
    return /^[a-zA-Z]{3,6}$/.test(letters) ? letters.toUpperCase() : '';
}

export function delivery(rack: string, crossing: number, word: string) {
    const port = ports[crossing - 1];
    if (!manifest.has(word) || word.length < port.minimum || !word.includes(port.letter)) {
        return 0;
    }
    return findTiles(rack, word).includes(-1) ? 0 : word.length;
}

export function findTiles(rack: string, word: string) {
    const available = [...rack];
    return word.split('').map((letter) => {
        const tile = available.indexOf(letter.toUpperCase());
        if (tile !== -1) {
            available[tile] = '';
        }
        return tile;
    });
}
