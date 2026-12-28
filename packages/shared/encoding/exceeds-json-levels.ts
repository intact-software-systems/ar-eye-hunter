/**
 * Whether the JSON text opens more than `levels` arrays and objects inside each other. Reads the text once and parses
 * nothing: brackets inside a string do not count, and a text that is no JSON is left to its parser.
 */
export function exceedsJsonLevels(text: string, levels: number): boolean {
    let level = 0;
    let insideString = false;
    for (let index = 0; index < text.length; index += 1) {
        const character = text[index];
        if (insideString) {
            if (character === '\\') {
                index += 1;
            }
            else if (character === '"') {
                insideString = false;
            }
        }
        else if (character === '"') {
            insideString = true;
        }
        else if (character === '{' || character === '[') {
            level += 1;
            if (level > levels) {
                return true;
            }
        }
        else if (character === '}' || character === ']') {
            level -= 1;
        }
    }
    return false;
}
