### Fixed

- Typing a link or bare URL that Markdown doesn't read as one, such as `[a](<b) c` or `www., x`, and moving the caret away no longer loops the editor's link plugins endlessly.
- Typing a tag inside footnote-like brackets, such as `[^<b>]`, no longer makes a footnote reference that saves back as different text.
