interface LagoonLifeProps {
    readonly still: boolean;
    readonly explore: () => void;
    readonly choose: () => void;
}

export function LagoonLife({ still, explore, choose }: LagoonLifeProps) {
    return (
        <div className={still ? 'lagoon-life still' : 'lagoon-life'}>
            <button aria-label="Meet the trout" title="Explore lagoon" onClick={explore}>
                <svg viewBox="0 0 90 54" aria-hidden>
                    <path fill="#b3fff7" d="M2 45h75v2H2zM12 50h40v2H12zM69 51h13v2H69z" />
                    <path fill="#124562" d="M8 11h9v6h8v5h6v-7h12V5h12v6h12v5h9v6h6v14h-7v6H36v-5H25v-5h-6v7H8z" />
                    <path fill="#f57e34" d="M10 15h5v5h7v9h-6v6h-6zM29 24h5v-6h13V8h6v7h12v4h9v6h5v9H32v-5h-3z" />
                    <path fill="#ffdc86" d="M36 22h22v5H36zM59 18h12v4H59z" />
                    <path fill="#fff1ce" d="M36 32h32v3h5v4H38zM63 22h9v9h-9z" />
                    <path fill="#122d43" d="M67 23h5v6h-5zM41 18h4v4h-4zM51 24h4v4h-4z" />
                    <path fill="#dc5626" d="M43 29h14v4h-5v4h-9z" />
                </svg>
            </button>
            <button aria-label="Explore the islands" title="Choose world" onClick={choose}>
                <svg viewBox="0 0 84 50" aria-hidden>
                    <path
                        fill="#18324b"
                        d="M4 6h17v5h8v5h9v6h12v-7h12v-5h18v7H65v6H54v8H43v7H28v-6H16v-6h10v-6h-8v-6H4z"
                    />
                    <path fill="white" d="M16 6h9v5h8v5h7v6h8v-9h12V8h10v6h-8v6H51v8h-9v6H30v-5h-6v-4h9v-6h-7v-6H16z" />
                    <path fill="#ffc45c" d="M43 29h10v4H43z" />
                </svg>
            </button>
            <svg className="bridge-traveller" viewBox="0 0 16 25" aria-hidden>
                <path fill="#202d44" d="M2 2h12v17h-3v6H8v-6H6v6H2z" />
                <path fill="#fdc384" d="M6 4h8v6H6z" />
                <path fill="#e53726" d="M2 0h12v3h2v2H2zM2 11h12v7H2z" />
                <path fill="#ffcb4a" d="M0 10h5v9H0z" />
            </svg>
        </div>
    );
}
