import type { Adventure } from '../create-adventure.ts';
import { journeys } from './journey-for.ts';

export const paintings = {
    'The Flooded Village': (
        <svg viewBox="0 0 160 96" aria-hidden>
            <path fill="#f9d296" d="M0 0h160v96H0z" />
            <circle cx="90" cy="24" r="16" fill="#fff4c8" />
            <path fill="#598b95" d="M0 41L34 15l45 31 54-33 27 21v42H0z" />
            <path fill="#fff5d6" d="M11 37h39v34H11zM108 41h40v32h-40z" />
            <path fill="#2774be" d="M3 40l27-25 29 25zM26 49h10v15H26z" />
            <path fill="#b6413e" d="M99 43l28-25 29 25z" />
            <path fill="#21859f" d="M0 54q40-12 80 0t80 0v42H0z" />
            <path fill="#ff743b" d="M39 66h72l-12 14H50z" />
            <path fill="#fff" d="M55 65V45h30v20zM60 86h60v3H60z" />
            <path fill="#223956" d="M60 49h8v9h-8zm13 0h8v9h-8z" />
        </svg>
    ),
    'The Lost Colours': (
        <svg viewBox="0 0 160 96" aria-hidden>
            <path fill="#395f92" d="M0 0h160v96H0z" />
            <path fill="#aacbea" d="M0 55L33 10l34 46 29-39 64 44v35H0z" />
            <path fill="#edfbff" d="M0 69Q60 48 160 72v24H0z" />
            {['#fb525f', '#358cff', '#ffcf44'].map((fill, index) => (
                <g key={fill} transform={'translate(' + (34 + index * 46) + ' ' + (index === 1 ? 34 : 48) + ')'}>
                    <path fill="#237861" d="M-3 0h6v22h8v-5h7v11H3v6h-6z" />
                    <path fill={fill} d="M-8-18H8v9h10V8H8v9H-8V8h-10V-9h10z" />
                    <path fill="#fff" d="M-5-5H5V5H-5z" />
                </g>
            ))}
        </svg>
    ),
    'The Sleeping Giant': (
        <svg viewBox="0 0 160 96" aria-hidden>
            <path fill="#20395c" d="M0 0h160v96H0z" />
            <circle cx="118" cy="22" r="15" fill="#fff4b3" />
            <path fill="#365883" d="M0 65L30 24l23 21 24-18 50 29 23-16 10 9v47H0z" />
            <path fill="#648d79" d="M0 72h18V44h11V24h54v10h16v21h13v19h48v22H0z" />
            <path fill="#9fcd77" d="M20 35V22h15V12h26v7h22v9h12v8H72v-6H48v6z" />
            <path fill="#132841" d="M37 47h6v5h12v-5h6v10H37zm32 0h6v5h12v-5h6v10H69z" />
            <path fill="#ffcd5e" d="M119 51l25-6v28h-11v-9h6V53l-15 4v20h-12v-9h7z" />
        </svg>
    ),
    'The Enchanted Forest': (
        <svg viewBox="0 0 160 96" aria-hidden="true">
            <path fill="#24214e" d="M0 0h160v96H0z" />
            <circle cx="111" cy="22" r="14" fill="#fff6bc" />
            <path fill="#19586a" d="M0 58L19 5l17 42 11-20 21 55 40-18 24-49 8 26 20-30v85H0z" />
            <path fill="#0e3342" d="M0 80l30-15 48 11 47-11 35 12v19H0z" />
            <path fill="#eaab50" d="M60 31l13-17h12l13 17-5 37 8 5H57l8-5z" />
            <path fill="#fff4a8" d="M66 35h26l-4 28H70zM34 32h4v4h-4zm75 23h5v5h-5zm-55-6h-5v-5h5z" />
            <path fill="#fb82a8" d="M9 78q14-29 28 0zm112 3q10-23 22 0z" />
        </svg>
    ),
    'The Forgotten Valley': (
        <svg viewBox="0 0 160 96" aria-hidden="true">
            <path fill="#f4be76" d="M0 0h160v96H0z" />
            <path fill="#627d78" d="M0 7l60 60 55-38 12 4 33-29v92H0z" />
            <path fill="#744553" d="M51 42h22V9h10v32l18-14 15 10V16h10v29l9 8v32H51z" />
            <path fill="#ffc048" d="M88 50h12v14H88zm20 0h12v14h-12z" />
            <path fill="#88c8ce" d="M0 83h160v13H0z" />
            <circle fill="#9e5333" stroke="#e68843" strokeWidth="7" cx="47" cy="60" r="24" />
            <path fill="none" stroke="#ffb34f" strokeWidth="5" d="M47 36v48M23 60h48M30 43l34 34M30 77l34-34" />
        </svg>
    ),
    'The Deep Blue': (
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
    ),
    'Cloud Kingdom': (
        <svg viewBox="0 0 160 96" aria-hidden="true">
            <path fill="#7396ee" d="M0 0h160v96H0z" />
            <path fill="#c1e9ff" d="M0 34q20-18 35 8l47 19 78-29v64H0z" />
            <path fill="#5a4598" d="M98 83V43l9-17 9 17v14h10V31l9-21 9 21v51z" />
            <path fill="#ffce56" d="M135 10v-8l17 4zM106 43h4v9h-4zm27-11h4v9h-4z" />
            <path fill="white" d="M0 67q19-19 33 4q22-19 37 7 15-26 38-10 15-20 31-8 12-12 21-9v45H0z" />
            <path fill="#683552" d="M35 39h33l-6 17H41z" />
            <ellipse cx="51" cy="27" rx="34" ry="18" fill="#ee6652" />
            <path fill="#ffcf59" d="M17 27q34-19 68 0-34 19-68 0" />
        </svg>
    ),
    'Dragon Island': (
        <svg viewBox="0 0 160 96" aria-hidden="true">
            <path fill="#d94f46" d="M0 0h160v96H0z" />
            <circle fill="#ffc454" cx="52" cy="31" r="26" />
            <path fill="#442e49" d="M0 67l36-38h26l28 41 70-36v62H0z" />
            <path fill="#ff9041" d="M36 29h26l14 23-19-13 3 22-17-23-22 23z" />
            <path fill="#ffdb5d" d="M105 45l-9-35 21 19 20-16-6 31z" />
            <path fill="#157782" d="M76 82v-21l21-9 8-23 28 5 7 26 20 18v18H96l20-16z" />
            <path fill="#ffe193" d="M103 45l15 2-5 9h-8zM81 77h10l-4 9z" />
        </svg>
    )
};

export function FantasyMissions({ choose }: { readonly choose: (name: Adventure) => void; }) {
    return journeys.map(({ name, pitch }) => (
        <button
            key={name}
            className="mission-card"
            aria-label={name}
            onClick={() => choose(name)}
        >
            {paintings[name]}
            <span>
                <strong>{name}</strong>
                {pitch}
            </span>
        </button>
    ));
}
