interface HeaderProps {
    readonly busy: boolean;
    readonly title: string;
    readonly back: () => void;
    readonly cancel: () => void;
}

export function LaunchHeader({ busy, title, back, cancel }: HeaderProps) {
    return (
        <div className="row">
            <button disabled={busy} onClick={back}>Back</button>
            <strong>{title}</strong>
            <button disabled={busy} onClick={cancel}>Cancel</button>
        </div>
    );
}
