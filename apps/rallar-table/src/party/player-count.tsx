export function PlayerCount(
    { counts, count, select }: {
        readonly counts: readonly number[];
        readonly count: number;
        readonly select: (count: number) => void;
    }
) {
    if (counts.length === 1) {
        return null;
    }
    return (
        <>
            <h2>Players</h2>
            <div className="levels">
                {counts.map((n) => (
                    <button
                        type="button"
                        key={n}
                        aria-label={n + ' players'}
                        aria-pressed={count === n}
                        onClick={() => select(n)}
                    >
                        {n}
                    </button>
                ))}
            </div>
        </>
    );
}
