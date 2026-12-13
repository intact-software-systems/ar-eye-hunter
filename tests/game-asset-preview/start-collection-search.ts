import { catalog, toTitle } from './studio-catalog.ts';
import type { StudioAsset, StudioLayout } from './vite.config.ts';

interface SearchResult {
    readonly asset: StudioAsset | StudioLayout;
    readonly action: string | undefined;
}

export function startCollectionSearch(collection: HTMLElement, select: (result: SearchResult) => void) {
    const search = document.querySelector<HTMLInputElement>('input[type=search]')!;
    const clear = document.querySelector<HTMLButtonElement>('#clear')!;
    const matches = document.querySelector('#matches')!;
    const results = document.querySelector<HTMLElement>('#results')!;
    search.disabled = catalog.length === 0;
    search.oninput = showResults;
    clear.onclick = () => {
        search.value = '';
        showResults();
        search.focus();
    };

    function showResults() {
        const query = search.value.trim().toLowerCase();
        collection.hidden = !!query;
        clear.hidden = results.hidden = !query;
        results.replaceChildren();
        matches.textContent = '';
        if (!query) {
            return;
        }
        const found = searchCatalog(query.split(/\s+/));
        for (const result of found) {
            const button = createResult(result);
            button.onclick = () => select(result);
            results.append(button);
        }
        const count = found.length;
        matches.textContent = count ? count + (count === 1 ? ' match' : ' matches') : 'No matches';
    }
}

function searchCatalog(terms: readonly string[]): SearchResult[] {
    const found: SearchResult[] = [];
    for (const asset of catalog) {
        const title = [toTitle(asset.id), asset.id, asset.label, asset.game].join(' ');
        const actions = 'levels' in asset ? Object.keys(asset.levels[0].clipSeconds) : [];
        for (const action of [undefined, ...actions]) {
            const text = (title + ' ' + (action ?? '')).toLowerCase();
            if (terms.every((term) => text.includes(term))) {
                found.push({ asset, action });
            }
        }
    }
    return found;
}

function createResult({ asset, action }: SearchResult) {
    const button = document.createElement('button');
    const name = document.createElement('span');
    const detail = document.createElement('small');
    const title = toTitle(asset.id);
    detail.textContent = action ? title + ' · ' + asset.label : asset.label;
    name.append(action ?? title, detail);
    button.append(name);
    return button;
}
