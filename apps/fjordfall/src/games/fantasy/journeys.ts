import type { Adventure, AdventurePower } from '../create-adventure.ts';

const journeys = [
    {
        name: 'The Deep Blue',
        powers: ['Drive'],
        instructions: 'Steer your submarine to the pearl. Take the kelp arch or the coral shelf to the sunken bell.',
        pitch: 'Turn a drawing into a submarine and wake a sunken bell.',
        example: {
            name: 'Submarine',
            rows: [
                '        YNN',
                '        Y',
                '       RRR',
                'Y    YYYYYYYY',
                'RY  YWNNYWNWYY',
                'RYYYYWBBYWBBYYY',
                'RY  YYYYYYYYYY',
                'Y    RRRRRRRR'
            ]
        }
    },
    {
        name: 'Cloud Kingdom',
        powers: ['Fly'],
        instructions:
            'Fly straight through the star and the arch. Or rise over the arch and descend to light the Sky Crown.',
        pitch: 'Build an airship and carry a star above the clouds.',
        example: {
            name: 'Airship',
            rows: [
                '      RRRRRR',
                '    RRWWWWWWRR',
                'Y  RWWYYWWYYWWR',
                'YYRWWYYYYYYYYWWR',
                'YYRBBYYYYYYYYBBR',
                'Y  RBBYYBBYYBBR',
                '    RRRRRRRRRR',
                '      N    N',
                '     YYYYYYYY',
                '      NWWWWN',
                '       NNNN'
            ]
        }
    },
    {
        name: 'Dragon Island',
        powers: ['Walk', 'Crawl'],
        instructions: 'Carry a hot ember past the fire flowers or ice spires to warm the sleeping dragon.',
        pitch: 'Draw a creature that loves heat and wake a dragon.',
        example: {
            name: 'Emberling',
            rows: [
                '          Y  Y',
                '         RYRRYY',
                '    R Y  RRWNRRR',
                'Y  RRYRRRRRWNRRR',
                'RYRRRRRRRRRYYYY',
                ' RRRRYYYYYYRR',
                '   YYYYYYYY',
                '   RR    RR',
                '  RRY   RRY'
            ]
        }
    }
] satisfies {
    name: Adventure;
    powers: AdventurePower[];
    instructions: string;
    pitch: string;
    example: { name: string; rows: string[]; };
}[];

export { journeys };

export function journeyFor(name: Adventure) {
    return journeys.find((journey) => journey.name === name);
}
