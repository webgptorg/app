import { describe, expect, it } from 'vitest';

import { agentBookModel, newAgentBook } from './agent-book';

describe('agent Book drafts', () => {
    it('keeps an uppercase persona literal in a new draft', () => {
        expect(newAgentBook('AI Analyst', 'API design')).toBe('AGENT Ai Analyst\nPERSONA\n\\API design\n');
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
