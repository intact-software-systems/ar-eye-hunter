export function ComparePlain({ compare }: { readonly compare: (held: boolean) => void; }) {
    return (
        <button
            onPointerDown={(event) => {
                if (event.isPrimary && event.button === 0) {
                    event.preventDefault();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    compare(true);
                }
            }}
            onPointerUp={() => compare(false)}
            onPointerCancel={() => compare(false)}
            onLostPointerCapture={() => compare(false)}
            onBlur={() => compare(false)}
            onKeyDown={(event) => {
                if (event.key === ' ' || event.key === 'Enter') {
                    event.preventDefault();
                    compare(true);
                }
            }}
            onKeyUp={() => compare(false)}
            onContextMenu={(event) => event.preventDefault()}
        >
            Hold for plain
        </button>
    );
}
