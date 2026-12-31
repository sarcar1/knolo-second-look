// scanPython as proposed in HiveForensics-AI/knolo-core#524 at commit d9d0f710,
// compiled from TypeScript. Only the export was added. Apache-2.0.
function scanPython(filePath, text) {
    const lines = text.split(/\r?\n/u);
    const chunks = [];
    const classIndents = [];
    let index = 0;
    while (index < lines.length) {
        const line = lines[index] ?? '';
        if (line.trim() === '') {
            index += 1;
            continue;
        }
        const indent = leadingSpaces(line);
        while (classIndents.length > 0 &&
            indent <= (classIndents[classIndents.length - 1] ?? -1)) {
            classIndents.pop();
        }
        const matched = /^([ \t]*)(?:async\s+)?def\s+([A-Za-z_]\w*)\b/u.exec(line);
        const classMatched = /^([ \t]*)class\s+([A-Za-z_]\w*)\b/u.exec(line);
        const found = classMatched ?? matched;
        if (!found) {
            index += 1;
            continue;
        }
        let start = index;
        while (start > 0) {
            const previous = lines[start - 1] ?? '';
            if (leadingSpaces(previous) === indent &&
                previous.trim().startsWith('@')) {
                start -= 1;
                continue;
            }
            break;
        }
        const headerEnd = pythonHeaderEnd(lines, index);
        const end = pythonBlockEnd(lines, headerEnd, indent);
        const name = sanitizeName(found[2] ?? 'anon');
        const kind = classMatched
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
        if (classMatched)
            classIndents.push(indent);
        index = headerEnd + 1;
    }
    return chunks;
}
function pythonHeaderEnd(lines, header) {
    let depth = 0;
    let quote = null;
    for (let cursor = header; cursor < lines.length; cursor += 1) {
        const line = lines[cursor] ?? '';
        for (let pos = 0; pos < line.length; pos += 1) {
            const ch = line[pos] ?? '';
            if (quote !== null) {
                if (ch === '\\') {
                    pos += 1;
                    continue;
                }
                if (quote.length === 3) {
                    if (line.slice(pos, pos + 3) === quote) {
                        quote = null;
                        pos += 2;
                    }
                }
                else if (ch === quote) {
                    quote = null;
                }
                continue;
            }
            if (ch === '#')
                break;
            if (ch === "'" || ch === '"') {
                const triple = line.slice(pos, pos + 3);
                if (triple === "'''" || triple === '"""') {
                    quote = triple;
                    pos += 2;
                }
                else {
                    quote = ch;
                }
                continue;
            }
            if (ch === '(' || ch === '[' || ch === '{')
                depth += 1;
            else if (ch === ')' || ch === ']' || ch === '}')
                depth = Math.max(0, depth - 1);
            else if (ch === ':' && depth === 0)
                return cursor;
        }
        if (quote !== null && quote.length === 1)
            quote = null;
    }
    return header;
}
function pythonBlockEnd(lines, header, indent) {
    let cursor = header + 1;
    let last = header + 1;
    while (cursor < lines.length) {
        const line = lines[cursor] ?? '';
        if (line.trim() === '') {
            cursor += 1;
            continue;
        }
        if (leadingSpaces(line) <= indent)
            break;
        cursor += 1;
        last = cursor;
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
