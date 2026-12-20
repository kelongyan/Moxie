### Fixed

- Stopping Moxie AI while it writes keeps the proposal the user still sees in the next request's history, instead of leaving the model unaware of it.
- The AI panel and Quick Ask can write at the same time without cancelling each other's drafts or resolving against the wrong selection.
- A rewrite keeps a picture when its single block is replaced by text, and choosing some sentences of a rewritten passage now applies exactly the sentences taken.
- Refused or failed proposals read "No longer applicable" instead of "Rejected".

### Improved

- Search and document reads stay within their length limits, counted in characters, so a single long line cannot flood a request.
- Memory tidy keeps a memory when the update it was to merge into failed, and malformed tool arguments from a model are reported instead of run as empty input.
- API keys are no longer saved or sent for a plain-http endpoint outside this computer (`localhost` still works), and credential files are readable only by the signed-in user on Windows.
