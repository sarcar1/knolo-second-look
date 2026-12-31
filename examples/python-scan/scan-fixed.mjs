// scanPython as proposed in HiveForensics-AI/knolo-core#524 at commit 589386d4,
// compiled from TypeScript. Only the export was added. Apache-2.0.
function scanPython(filePath, text) {
    const lines = text.split(/\r?\n/u);
    const layout = pythonLayout(lines);
    const chunks = [];
    const classIndents = [];
    let decorated = null;
    for (let index = 0; index < lines.length; index += 1) {
        if (layout[index]?.kind !== 'statement')
            continue;
        const line = lines[index] ?? '';
        const indent = leadingSpaces(line);
        while (classIndents.length > 0 &&
            indent <= (classIndents[classIndents.length - 1] ?? -1)) {
            classIndents.pop();
        }
        if (line.trim().startsWith('@')) {
            decorated ??= index;
            continue;
        }
        const start = decorated ?? index;
        decorated = null;
        const found = PYTHON_DEFINITION.exec(line);
        if (!found)
            continue;
        const isClass = found[1] === 'class';
        const headerEnd = pythonHeaderEnd(layout, index);
        const end = pythonBlockEnd(lines, layout, index, indent);
        const name = sanitizeName(found[2] ?? 'anon');
        const kind = isClass
            ? 'class'
            : classIndents.length > 0
                ? 'method'
                : 'function';
        const body = lines.slice(start, end).join('\n').trim();
        const signature = lines
            .slice(start, headerEnd + 1)
            .map((entry) => entry.trim())
            .join('\n');
        chunks.push({
            id: chunkId(filePath, start + 1, end, kind, name),
            path: filePath,
            start: start + 1,
            end,
            kind,
            name,
            text: body,
            signature,
        });
        if (isClass)
            classIndents.push(indent);
    }
    return chunks;
}
const PYTHON_DEFINITION = /^[ \t]*(?:async\s+)?(def|class)\s+([\p{L}_][\p{L}\p{N}_]*)/u;
/**
 * Says what each line is, so that text in a docstring is not read as code and
 * a statement may span lines. If a triple-quoted string is never closed, as in a
 * half-finished edit, strings are read line by line instead, so that the
 * definitions after it are still found.
 */
function pythonLayout(lines, blockStrings = true) {
    const layout = [];
    let depth = 0;
    let quote = '';
    let joined = false;
    let colonSeen = false;
    for (const line of lines) {
        // A definition cannot start inside a bracket, so an unclosed one ended here.
        if (quote === '' && depth > 0 && PYTHON_DEFINITION.test(line))
            depth = 0;
        const trimmed = line.trim();
        const inside = quote !== '' || depth > 0 || joined;
        const kind = inside
            ? 'inside'
            : trimmed === ''
                ? 'blank'
                : trimmed.startsWith('#')
                    ? 'comment'
                    : 'statement';
        if (kind === 'statement')
            colonSeen = false;
        let colon = false;
        joined = false;
        for (let pos = 0; pos < line.length; pos += 1) {
            const ch = line[pos] ?? '';
            if (ch === '\\') {
                joined = pos === line.length - 1;
                pos += 1;
            }
            else if (quote !== '') {
                if (line.startsWith(quote, pos)) {
                    pos += quote.length - 1;
                    quote = '';
                }
            }
            else if (ch === '#') {
                break;
            }
            else if (ch === "'" || ch === '"') {
                const triple = blockStrings && line.startsWith(ch.repeat(3), pos);
                quote = triple ? ch.repeat(3) : ch;
                pos += quote.length - 1;
            }
            else if (ch === '(' || ch === '[' || ch === '{') {
                depth += 1;
            }
            else if (ch === ')' || ch === ']' || ch === '}') {
                depth = Math.max(0, depth - 1);
            }
            else if (ch === ':' && depth === 0 && !colonSeen) {
                colon = true;
                colonSeen = true;
            }
        }
        // Only a triple-quoted string, or a line ending in `\\`, runs on.
        if (quote.length === 1 && !joined)
            quote = '';
        layout.push({ kind, colon });
    }
    if (quote.length === 3)
        return pythonLayout(lines, false);
    return layout;
}
function pythonHeaderEnd(layout, header) {
    let cursor = header;
    while (!layout[cursor]?.colon) {
        cursor += 1;
        if (layout[cursor]?.kind !== 'inside')
            return header;
    }
    return cursor;
}
function pythonBlockEnd(lines, layout, header, indent) {
    let last = header + 1;
    for (let cursor = header + 1; cursor < lines.length; cursor += 1) {
        const kind = layout[cursor]?.kind;
        if (kind === 'blank')
            continue;
        const deeper = leadingSpaces(lines[cursor] ?? '') > indent;
        if (kind === 'statement' && !deeper)
            break;
        // A comment further left does not end the block, and is not its last line.
        if (kind === 'comment' && !deeper)
            continue;
        last = cursor + 1;
    }
    return last;
}
function chunkId(filePath, start, end, kind, name) {
    return `chunk/${filePath}#L${start}-L${end}/${kind}/${name}`;
}
function sanitizeName(name) {
    const cleaned = name.replace(/[^A-Za-z0-9_$]/gu, '_').replace(/^_+/u, '');
    const token = cleaned.slice(0, 64);
    if (!token)
        return 'anon';
    if (!/^[A-Za-z_$]/u.test(token))
        return `n_${token}`.slice(0, 64);
    return token;
}
function leadingSpaces(line) {
    // Python expands a tab to the next multiple of 8 columns.
    let width = 0;
    for (const char of /^[ \t]*/u.exec(line)?.[0] ?? '') {
        width = char === '\t' ? width + 8 - (width % 8) : width + 1;
    }
    return width;
}
export { scanPython };
