import { describe, expect, it } from 'vitest';

import { agentBookModel, agentBookName, newAgentBook } from './agent-book';

describe('agent Book drafts', () => {
    it('keeps an uppercase persona literal in a new draft', () => {
        expect(newAgentBook('Analyst AI', 'API design')).toBe('AGENT Analyst AI\nPERSONA\n\\API design\n');
    });

    it('keeps literal openings and short uppercase prose outside the declaration', () => {
        expect(newAgentBook('Ada', '\\path')).toBe('AGENT Ada\nPERSONA\n\\\\path\n');
        expect(newAgentBook('Ada', '~~~text')).toBe('AGENT Ada\nPERSONA\n\\~~~text\n');
        expect(newAgentBook('Ada', 'AI helper')).toBe('AGENT Ada\nPERSONA\nAI helper\n');
        expect(agentBookName('\uFEFF\nAGENT Ada AI\nRULE Test')).toBe('Ada AI');
        expect(agentBookName(' \r\n')).toBeNull();
        expect(agentBookName('AGENT')).toBeNull();
    });

    it('appends a single block without changing the existing line endings or the trailing newline', () => {
        const next = [{ model: 'one' }, { model: 'two' }, { model: 'one' }];
        expect(agentBookModel('AGENT Ada')?.replace(next)).toBe('AGENT Ada\nMODEL\nmodel=one\nmodel=two');
        expect(agentBookModel('AGENT Ada\r\n')?.replace([{}])).toBe('AGENT Ada\r\nMODEL *\r\n');
        expect(agentBookModel('AGENT Ada\nMODEL model=one')?.replace([{}])).toBe('AGENT Ada\nMODEL *');
    });

    it('leaves unmodified alternatives intact and refuses a destructive empty replacement', () => {
        const source = 'AGENT Ada\nMODELS   model=*   harness=custom\nNOTE keep me';
        const model = agentBookModel(source);
        expect(model?.rows).toEqual([{ harness: 'custom' }]);
        expect(model?.replace([{ harness: 'custom' }])).toBe(source);
        expect(() => model?.replace([])).toThrow('MODEL needs at least one alternative');
        expect(() => model?.replace([{ model: 'two words' }])).toThrow('Each MODEL field requires one value');
    });

    it('does not rewrite an unrecognized or incomplete source', () => {
        for (const source of [
            '',
            '   ',
            'AGENT',
            'TASK Daily',
            'CHAT Help',
            'AGENT Ada\nENTITY task',
            'AGENT Ada\nMODEL',
            'AGENT Ada\nMODEL bad',
            'AGENT Ada\nMODEL other=value',
            'AGENT Ada\nMODEL model=one\n~~~',
            'AGENT Ada\n~~~example\nMODEL model=one',
        ]) {
            expect(agentBookModel(source)).toBeNull();
        }
    });

    it('retains the original legacy header, line endings and literal MODEL examples', () => {
        const source = [
            'Old agent',
            'PERSONA Example:',
            '```book',
            'MODEL model=example',
            '```',
            'MODEL model=old runtime=local',
            '',
            'NOTE Keep this literal text.',
        ].join('\r\n');
        const model = agentBookModel(source);
        expect(model?.rows).toEqual([{ model: 'old', runtime: 'local' }]);
        expect(model?.replace([{ model: 'new', runtime: 'local' }])).toBe(source.replace('model=old', 'model=new'));
    });

    it('leaves malformed, ambiguous or non-agent model blocks for raw editing', () => {
        expect(agentBookModel('AGENT Ada\nMODEL model=one model=two\n')).toBeNull();
        expect(agentBookModel('AGENT Ada\nMODEL *\nMODEL model=two\n')).toBeNull();
        expect(agentBookModel('Old task\nENTITY TASK\nMODEL *\n')).toBeNull();
        expect(agentBookModel('AGENT Ada\nNOTE Example\n```book\nMODEL *\n')).toBeNull();
    });

    it('uses the engine’s MODEL aliases and fields without touching the rest of the draft', () => {
        const source = 'AGENT Ada\nMODELS model=old region=eu\nPERSONA Write tests.\n';
        const syntax = { modelAliases: ['MODELS'], modelFields: ['model', 'region'] };
        expect(agentBookModel(source)).toBeNull();
        const draft = agentBookModel(source, syntax);
        expect(draft?.rows).toEqual([{ model: 'old', region: 'eu' }]);
        expect(draft?.replace([{ model: 'new', region: 'eu' }])).toBe(
            'AGENT Ada\nMODEL model=new region=eu\nPERSONA Write tests.\n',
        );
    });
});
