/** The agent editor's small Book syntax snapshot. The engine validates all Book writes. */
const MODEL_FIELDS = ['harness', 'model', 'thinking', 'provider', 'origin', 'runtime'] as const;
type ModelField = (typeof MODEL_FIELDS)[number];
export type ModelRow = Partial<Record<ModelField, string>> & Record<string, string | undefined>;

interface ModelSyntax {
    readonly modelFields: readonly string[];
    readonly modelAliases: readonly string[];
}

const LEGACY_MODEL_SYNTAX: ModelSyntax = { modelFields: MODEL_FIELDS, modelAliases: ['MODELS'] };

const UPPER_WORD = /^\p{Lu}[\p{Lu}\p{M}]*$/u;
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})/;

/** Book commitments use the complete uppercase phrase at column zero, including unknown keywords. */
function commitment(line: string): { keyword: string; value: string } | undefined {
    if (!/^\p{Lu}/u.test(line)) return;
    const words: string[] = [];
    let end = 0;
    for (const word of line.matchAll(/\S+/g)) {
        if (!UPPER_WORD.test(word[0])) break;
        words.push(word[0]);
        end = word.index + word[0].length;
    }
    if (words.join('').length < 3) return;
    return { keyword: words.join(' '), value: line.slice(end).trim() };
}

/** Render the one-line declaration and preserve the persona as literal Book text. */
export function newAgentBook(name: string, description: string): string {
    const [first = '', ...rest] = name.trim().split(/\s+/);
    const start = UPPER_WORD.test(first)
        ? first.length === 1
            ? first.toLowerCase()
            : first.charAt(0) + first.slice(1).toLowerCase()
        : first;
    const header = `AGENT ${[start, ...rest].join(' ')}\n`;
    const persona = description.replace(/\s+/g, ' ').trim();
    if (!persona) return header;
    if (commitment(`PERSONA ${persona}`)?.keyword === 'PERSONA' && !FENCE.test(persona) && !persona.startsWith('\\')) {
        return `${header}PERSONA ${persona}\n`;
    }
    const escaped = FENCE.test(persona) || persona.startsWith('\\') || commitment(persona) !== undefined;
    return `${header}PERSONA\n${escaped ? '\\' : ''}${persona}\n`;
}

export function agentBookName(source: string): string | null {
    const header = source
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .find((line) => line.trim() !== '');
    const name = header?.trim().replace(/^(?:AGENT|TASK|CHAT)(?:\s+|$)/, '');
    return name ? name.slice(0, 256) : null;
}

function modelRow(line: string, fields: readonly string[]): ModelRow | undefined {
    const text = line.trim();
    if (text === '*') return {};
    const row: ModelRow = {};
    const seen = new Set<string>();
    for (const token of text.split(/\s+/)) {
        const [key, value] = token.match(/^([^=]+)=(\S+)$/)?.slice(1) ?? [];
        const field = fields.find((modelField) => modelField === key?.toLowerCase());
        if (!field || !value || seen.has(field)) return;
        seen.add(field);
        if (value !== '*') row[field] = value;
    }
    return row;
}

function formatRow(row: ModelRow, fields: readonly string[]): string {
    return (
        fields
            .flatMap((field) => {
                if (!Object.hasOwn(row, field)) return [];
                const value = row[field];
                if (value === undefined) return [];
                if (!/^\S+$/.test(value)) throw new Error('Each MODEL field requires one value');
                return [`${field}=${value}`];
            })
            .join(' ') || '*'
    );
}

interface ModelDraft {
    readonly rows: readonly ModelRow[];
    readonly replace: (rows: readonly ModelRow[]) => string;
}

/** Find the one model block outside literal content, and keep the rest of the draft byte-for-byte. */
export function agentBookModel(source: string, syntax: ModelSyntax = LEGACY_MODEL_SYNTAX): ModelDraft | null {
    const fields = [...new Set(syntax.modelFields)];
    const lines = source.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const header = lines.findIndex((line) => line.trim() !== '');
    const name = lines[header]?.replace(/^\uFEFF/, '').trim() ?? '';
    if (!name || /^(?:(?:TASK|CHAT)(?:\s|$)|AGENT$)/.test(name)) return null;

    const rows: ModelRow[] = [];
    let fence: string | undefined;
    let start: number | undefined;
    let end = header + 1;
    let inModel = false;
    for (const [index, raw] of lines.entries()) {
        if (index <= header) continue;
        const line = raw.trimEnd();
        const marker = FENCE.exec(line)?.[1];
        if (fence) {
            if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker)
                fence = undefined;
            continue;
        }
        if (marker) {
            if (inModel) return null;
            fence = marker;
            continue;
        }
        const part = commitment(line);
        if (part) {
            if (
                /^ENTITY (?:TASK|CHAT)$/.test(part.keyword) ||
                (part.keyword === 'ENTITY' && /^(?:TASK|CHAT)$/i.test(part.value))
            )
                return null;
            inModel = part.keyword === 'MODEL' || syntax.modelAliases.includes(part.keyword);
            if (!inModel) continue;
            if (start !== undefined) return null;
            start = index;
            end = index + 1;
        }
        const value = part?.value ?? line.replace(/^\\/, '').trim();
        if (!inModel || !value) continue;
        const row = modelRow(value, fields);
        if (!row) return null;
        rows.push(row);
        end = index + 1;
    }
    if (start === undefined ? fence !== undefined : rows.length === 0) return null;

    return {
        rows: rows.length ? rows : [{}],
        replace(next) {
            const newline = source.includes('\r\n') ? '\r\n' : '\n';
            const alternatives = [...new Set(next.map((row) => formatRow(row, fields)))];
            const [first, ...other] = alternatives;
            if (first === undefined) throw new Error('MODEL needs at least one alternative');
            if (start !== undefined && rows.map((row) => formatRow(row, fields)).join('\n') === alternatives.join('\n'))
                return source;
            const block = other.length === 0 ? `MODEL ${first}` : ['MODEL', ...alternatives].join(newline);
            if (start === undefined)
                return source.endsWith('\n') ? `${source}${block}${newline}` : `${source}${newline}${block}`;
            const terminator = lines[end - 1]?.match(/\r?\n$/)?.[0] ?? '';
            return lines.slice(0, start).join('') + block + terminator + lines.slice(end).join('');
        },
    };
}
