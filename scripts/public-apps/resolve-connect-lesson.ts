export interface ConnectLesson {
    readonly capability: string;
    readonly path: string;
    readonly tableAnchor: string;
}

export function resolveConnectLesson(index: string): ConnectLesson | undefined {
    const selected = index.match(/^- \[([^\]]+)\]\(\.\/room-live-channel\/README\.md\)/m);
    if (selected) {
        return { capability: selected[1], path: 'connect/', tableAnchor: 'table' };
    }
}
