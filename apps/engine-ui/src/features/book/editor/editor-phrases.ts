import { EditorState } from '@codemirror/state';
import type { Extension } from '@codemirror/state';

import { m } from '../../../paraglide/messages';
import { getLocale } from '../../../paraglide/runtime';

/** CodeMirror owns these controls, and looks up their English source phrases in this facet. */
export function editorPhrases(): Extension {
    if (getLocale() !== 'cs') return [];
    return EditorState.phrases.of({
        'Go to line': m.book_editor_go_to_line(),
        go: m.book_editor_go(),
        Find: m.book_editor_find(),
        Replace: m.book_editor_replace(),
        next: m.book_editor_next(),
        previous: m.book_editor_previous(),
        all: m.book_editor_all(),
        'match case': m.book_editor_match_case(),
        regexp: m.book_editor_regexp(),
        'by word': m.book_editor_by_word(),
        replace: m.book_editor_replace(),
        'replace all': m.book_editor_replace_all(),
        close: m.ui_close(),
        Diagnostics: m.book_editor_diagnostics(),
        'No diagnostics': m.book_editor_no_diagnostics(),
        '$ unchanged lines': m.book_editor_unchanged_lines({ count: '$' }),
        'replaced match on line $': m.book_editor_replaced_line({ line: '$' }),
        'replaced $ matches': m.book_editor_replaced_matches({ count: '$' }),
        'current match': m.book_editor_current_match(),
        'on line': m.book_editor_on_line(),
    });
}
