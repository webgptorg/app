import { newAgentBook } from '../book/language/agent-book';

export interface Brief {
    readonly name: string;
    readonly description: string;
}

/** The first draft follows the engine's Book syntax. The engine validates it at creation. */
export function bookTemplate({ name, description }: Brief): string {
    return newAgentBook(name, description);
}
