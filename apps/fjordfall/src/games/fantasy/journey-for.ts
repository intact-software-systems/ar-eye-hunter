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
    },
    {
        name: 'The Enchanted Forest',
        powers: ['Drive'],
        instructions: 'Light both lamps to wake the Heart Tree. At the pine follow mushrooms left or fireflies right.',
        pitch: 'Take a lantern into a forest that sleeps under the stars.',
        example: {
            name: 'Lantern',
            rows: [
                '     NNN',
                '    N   N',
                '    N   N',
                '   BBBBBBB',
                '  NNNNNNNNN',
                '   NYWWWYN',
                '   NYWWWYN',
                '   NYWWWYN',
                '   NYWWWYN',
                '   NRRRRRN',
                '  BBBBBBBBB'
            ]
        }
    },
    {
        name: 'The Forgotten Valley',
        powers: ['Drive'],
        instructions:
            'Collect the gear and coil. Follow the pines or mill wheels to forge a motor and restart the workshop.',
        pitch: 'Make a machine to bring a silent workshop back to life.',
        example: {
            name: 'Tinker',
            rows: [
                '  NNN',
                '   R    YYYYY',
                '   R    YWWNY',
                '  BBBBBBBWWNY',
                ' YBBBBBBYYYYYY',
                ' YWRRRRRRRRRRR',
                ' NNNNNNNNNNNNN',
                '  NYN     NYN',
                '  NNN     NNN'
            ]
        }
    },
    {
        name: 'The Sleeping Giant',
        powers: ['Drive'],
        instructions:
            'Drive up to the giant and tap Honk to sing. Or try the bell, build a machine or send a flash of light.',
        pitch: 'Wake a sleeping giant with a song, a nudge or a flash.',
        example: {
            name: 'Songbird',
            rows: [
                '      RRR',
                '    YYYYYY',
                '   YYYNYYYW',
                'Y YYYYYYYY',
                'YYYYRRRYY',
                ' YRRRRRY',
                '   YYYY',
                '   N  N'
            ]
        }
    },
    {
        name: 'The Lost Colours',
        powers: ['Drive'],
        instructions: 'Drive through each snow flower. Or try a light signal or draw a path for a helper.',
        pitch: 'Bring back the colours of a frozen garden.',
        example: {
            name: 'Bumblebee',
            rows: ['   WW WW', '  WWW WWW', 'NNYNNYNNYY', ' NYNNYNYWNY', '  YNNYNYYY', '   N  N']
        }
    },
    {
        name: 'The Flooded Village',
        powers: ['Boat', 'Fly'],
        instructions: 'Sail or fly low to collect the family. Take them past the flooded houses to the blue roof.',
        pitch: 'Rescue a family from the rising water.',
        example: {
            name: 'Rescue tug',
            rows: ['    NNN', '     R', '   WWWWW', '   WBWBW', '   WWWWW', 'NRRRRRRRRRN', ' NNNNNNNNN', '  YYYYYYY']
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
