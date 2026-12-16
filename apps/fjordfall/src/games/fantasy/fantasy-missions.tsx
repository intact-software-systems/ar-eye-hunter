import type { Adventure } from '../create-adventure.ts';

export const submarine = {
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
};

export function FantasyMissions({ choose }: { readonly choose: (name: Adventure) => void; }) {
    return (
        <button className="mission-card" aria-label="The Deep Blue" onClick={() => choose('The Deep Blue')}>
            <svg viewBox="0 0 160 96" aria-hidden="true">
                <path fill="#105279" d="M0 0h160v96H0z" />
                <path fill="#217993" d="M0 0h160v13L60 8 0 19zM87 4l-68 77h32l50-77zM125 0l-52 68h14l51-68z" />
                <path fill="#093551" d="M0 45l27 22 31 14 60-12 42-36v63H0z" />
                <path fill="#2ebab0" d="M13 82Q2 51 16 32q-3 25 6 31l8-16-9 35zm129 0q-21-8-22-28l16 12 8-40v58z" />
                <path fill="#ffc653" d="M33 31l18 10a34 15 0 1 1 0 11L33 62zM68 32V19h16v5H74v8z" />
                <circle fill="#174b6a" cx="86" cy="45" r="9" />
                <circle fill="#a0edf2" cx="85" cy="43" r="6" />
                <circle fill="#fff1c6" cx="112" cy="71" r="8" />
                <path fill="#eb8871" d="M97 71l15 5 16-5-9 12h-14z" />
            </svg>
            <span>
                <strong>The Deep Blue</strong>Turn a drawing into a submarine and wake a sunken bell.
            </span>
        </button>
    );
}
