/**
 * What a typed `/word` and `@path` look like in the composer. CJK IMEs type
 * the slash as `、`, `／` or `・` and the at-sign as `＠`.
 */

/** The input is one `/word` still being typed: the kind picker is open. */
export const KIND_TRIGGER = /^[/／、・](\S*)$/;
/** An `@path` being typed at the end of the input: the file picker. */
export const MENTION_TRIGGER = /(?:^|\s)[@＠]([^\s@＠]*)$/;
/** The same `@path`, for removing it once a file is picked. */
export const MENTION_TOKEN = /(^|\s)[@＠][^\s@＠]*$/;
