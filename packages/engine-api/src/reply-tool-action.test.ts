import { describe, expect, it } from 'vitest';

import { replyToolAction } from './reply-tool-action';

describe('reply tool actions', () => {
    it('gives known tool calls a stable meaning across harnesses', () => {
        expect(replyToolAction('mcp__ptbk__create_task')).toBe('task.create');
        expect(replyToolAction('ptbk.create_task')).toBe('task.create');
        expect(replyToolAction('Read')).toBe('file.read');
        expect(replyToolAction('read_file')).toBe('file.read');
        expect(replyToolAction('Glob')).toBe('file.search');
        expect(replyToolAction('apply_patch')).toBe('file.edit');
        expect(replyToolAction('WebSearch')).toBe('web.search');
        expect(replyToolAction('web_search')).toBe('web.search');
        expect(replyToolAction('WebFetch')).toBe('web.open');
        expect(replyToolAction('shell')).toBe('command.run');
    });

    it('does not infer an action from an unrelated tool, its namespace, or a flattened argument', () => {
        expect(replyToolAction('mcp__custom__create_task')).toBeUndefined();
        expect(replyToolAction('web_search ponožky')).toBeUndefined();
        expect(replyToolAction('constructor')).toBeUndefined();
        expect(replyToolAction(null)).toBeUndefined();
    });
});
