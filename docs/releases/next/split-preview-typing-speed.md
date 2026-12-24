### Improved

- Typing in Source and Preview (split view) on a long document now re-parses only the changed Markdown blocks and their neighbours for the preview, instead of re-parsing the whole file on every pause.
- Long documents' previews in Source and Preview now draw only the blocks near the screen, using the preview's own scrollbar, instead of drawing every block into the DOM at once.
