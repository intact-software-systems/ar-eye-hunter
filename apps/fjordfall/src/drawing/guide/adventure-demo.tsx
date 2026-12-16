import type { Adventure } from './adventures.ts';

export function AdventureDemo({ name }: { name: Adventure['name']; }) {
    return (
        <svg role="img" aria-label={name + ' demonstration'} viewBox="0 0 80 74">
            {name === 'Collaboration' && (
                <>
                    <path fill="#418a86" d="M0 56h80v18H0z" />
                    <path fill="#65ebc7" className="guide-rise" d="M10 56V14h29v12H23v30z" />
                    <path fill="#ffad3c" className="guide-rise" d="M70 56V14H41v12h16v30z" />
                    <path fill="#102030" d="M0 56h80v18H0z" />
                    <path fill="#65ebc7" d="M11 58h11v11H11z" />
                    <path fill="#ffad3c" d="M58 58h11v11H58z" />
                </>
            )}
            {name === 'Fish' && (
                <>
                    <path fill="#237597" d="M0 30h80v44H0z" />
                    <g className="guide-swimmer">
                        <path fill="#ff9b4c" d="M12 33h5v5h7v-5h8v-5h16v5h8v5h6v10h-6v5H30v-5h-6v-3h-7v5h-5z" />
                        <path fill="white" d="M47 36h8v8h-8z" />
                        <path d="M51 38h4v4h-4z" />
                    </g>
                </>
            )}
            {name === 'Island' && (
                <>
                    <path fill="#237597" d="M0 46h80v28H0z" />
                    <g className="guide-rise">
                        <path fill="#b07146" d="M15 36h50v21H15z" />
                        <path fill="#84c86a" d="M15 32h50v10H15z" />
                        <path fill="#ffeab3" d="M37 26V15h-6l9-10 9 10h-6v11z" />
                    </g>
                    <path fill="#42acc2" d="M0 51h80v23H0z" />
                </>
            )}
            {name === 'Racing' && (
                <>
                    <path stroke="#65c7ec" strokeWidth="5" fill="none" d="M10 45V21h20v24m20 0V21h20v24" />
                    <path fill="#748592" d="M0 46h80v12H0z" />
                    <path className="guide-run" fill="#ffad3c" d="M10 36h10v10H10z" />
                </>
            )}
            {name === 'Escape room' && (
                <>
                    <path fill="#65c7ec" d="M45 20h23v36H45z" />
                    <path fill="#122431" d="M53 31h8v8h-2v7h-4v-7h-2z" />
                    <path className="guide-key" fill="#ffad3c" d="M8 29h12v5h17v8h-5v-4H20v5H8z" />
                </>
            )}
        </svg>
    );
}
