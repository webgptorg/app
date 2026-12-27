import { describe, expect, it } from 'vitest';
import { KNOWN_CAPABILITIES } from '../capabilities/capability';
import type { Decision } from '../capabilities/decisions';
import { createInMemoryEngine, DEFAULT_CAPABILITIES } from '../in-memory-client';

const item: Decision = {
    name: 'Missing proof', revision: '0'.repeat(64), path: 'decisions/proof.book', createdAt: '2026-12-27T12:00:00Z',
    agents: ['Accounting'], tasks: ['Filing'], chats: [], activities: [], summary: 'Which route?', context: 'Full context',
    options: [{key:'wait',label:'Wait',detail:'No external effect yet'}], multiple:false,impact:4,impactReason:'Material',status:'pending',history:[],
};
const signal = () => AbortSignal.timeout(1000);
describe('decisions@1', () => {
    it('negotiates the capability and validates a human-only revision', async () => {
        const { client } = createInMemoryEngine({capabilities:[...DEFAULT_CAPABILITIES,KNOWN_CAPABILITIES.decisions],seed:{decisions:[item]}});
        expect(await client.decisions.list(signal())).toMatchObject({kind:'ok',data:{pending:1,items:[item]}});
        expect(await client.decisions.mutate({name:item.name,revision:item.revision,kind:'answer',choices:['wait']},signal())).toMatchObject({kind:'ok',data:{status:'answered',resolution:{kind:'answer',future:true,actor:{via:'app'}}}});
        expect(await client.decisions.list(signal())).toMatchObject({kind:'ok',data:{pending:0}});
        expect(await client.decisions.mutate({name:item.name,revision:item.revision,kind:'answer',choices:['wait']},signal())).toMatchObject({kind:'problem',problem:{code:'revision-conflict'}});
    });
    it('does not advertise the capability on older engines', async () => {
        const {client}=createInMemoryEngine({capabilities:DEFAULT_CAPABILITIES});
        expect(await client.decisions.list(signal())).toMatchObject({kind:'problem',problem:{code:'capability-not-supported'}});
    });
});
