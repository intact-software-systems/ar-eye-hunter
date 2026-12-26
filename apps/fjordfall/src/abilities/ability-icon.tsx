import type { Ability } from './ability.ts';
import type { MovementPower } from './movement-power.ts';

const pictures: Record<Ability | MovementPower, string[]> = {
    Stay: ['   aa   ', '  aaaa  ', ' aawwaa ', 'aawwwwaa', 'baawwaab', '  aaaa  ', '  a  a  ', '  bbbb  '],
    Walk: [' aa     ', 'aaa     ', 'aaa  aa ', ' aa  aaa', '     aaa', ' bb  aa ', '        ', '     bb '],
    Crawl: ['     a a', '     waw', ' aa  aaa', 'awwaaabb', 'awaawaab', 'aaaabaaa', 'bbbbbbbb'],
    Swim: ['   aa   ', 'a aaaa  ', 'aawwwwa ', 'aaaawada', 'aawwwwa ', 'a aaaa  ', '   aa   '],
    Drive: ['  aaaa  ', '  awawa ', ' aawawaa', 'aaaaaaaa', 'bdabbadb', ' dd  dd '],
    Fly: ['      aw', '    aaww', '  aawww ', 'aawwaa  ', '  wa a  ', '  a     '],
    Float: ['    a   ', '   wa   ', '  wwaa  ', ' wwwaaa ', 'bbbbbbbb', ' aaaaaa ', 'wwwwwwww'],
    'Light up': ['   dd   ', '  dddd  ', ' bbbbbb ', ' bawwab ', ' bawwab ', ' baaaab ', ' bbbbbb '],
    'Play sound': ['   aa  w', '  aaa   ', ' aaaa  w', ' aaaa  w', '  aaa   ', '   aa  w'],
    Bounce: [' aaaaaa ', 'bbbbbbbb', ' w   w  ', '  www   ', '  w  w  ', ' bbbbbb '],
    'Open and close': ['aaaaaaaa', 'b wab ab', 'b wab ab', 'b wab ab', 'b wab ab', 'b wbb bb', 'b     bb'],
    Follow: [' aa   aa', ' aa   aa', '  ww  bb', '   ww   ', ' aa   aa', ' aa   aa'],
    Move: ['    a   ', '    aa  ', 'aaaaaaa ', 'wwwwwwww', 'bbbbbbb ', '    bb  ', '    b   '],
    'Pick up': ['   ww   ', '  wwww  ', '   bb   ', ' aaaaaa ', ' awwaab ', ' aaaabb ', ' bbbbbb '],
    Teleport: ['  aaaa  ', ' awbbwa ', ' aw  wa ', ' aw  wa ', ' aw  wa ', ' aw  wa ', ' bbbbbb '],
    Spin: ['  aaaa  ', ' aa  aa ', 'aa   aaa', 'a       ', 'bbb    b', ' bb  bb ', '  bbbb  ']
};
export function AbilityIcon({ name }: { name: Ability | MovementPower; }) {
    const accent: Record<Ability | MovementPower, string> = {
        Stay: '#b5e4ff',
        Walk: '#ffb778',
        Crawl: '#87e79b',
        Swim: '#62dbff',
        Drive: '#ff9854',
        Fly: '#77cdfd',
        Float: '#ffb457',
        'Light up': '#ffdb65',
        'Play sound': '#df95ff',
        Bounce: '#72ed94',
        'Open and close': '#e5ac76',
        Follow: '#fb9886',
        Move: '#78dffd',
        'Pick up': '#ebbd71',
        Teleport: '#bf94ff',
        Spin: '#64ead1'
    };
    const paint: Record<string, string> = { a: accent[name], b: '#527084', w: '#fff3da', d: '#091322' };
    return (
        <svg className="ability-icon" aria-hidden="true" viewBox="0 0 8 8" shapeRendering="crispEdges">
            {pictures[name].map((line, y) =>
                [...line].map((cell, x) =>
                    cell === ' ' ? null : <rect key={x} x={x} y={y} width="1" height="1" fill={paint[cell]} />
                )
            )}
        </svg>
    );
}
