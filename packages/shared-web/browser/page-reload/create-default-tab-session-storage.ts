/**
 * This tab's sessionStorage, which outlives a reload of the page in it. Each call reaches the storage only when made,
 * so a tab that denies it throws there, where the page reload code catches it, and not while the page is composed.
 */
export function createDefaultTabSessionStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
    return {
        getItem: (key) => sessionStorage.getItem(key),
        setItem: (key, value) => sessionStorage.setItem(key, value),
        removeItem: (key) => sessionStorage.removeItem(key)
    };
}
