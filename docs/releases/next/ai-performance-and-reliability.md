### Improved

- Long streamed edits no longer rescan the whole tool-argument JSON on every fragment, and proposal placement reuses one document serialization, so large writes stay responsive.
- The AI panel reads the document cache for its Memory view, only tracks pictures that are actually being generated, and checks whether a document is empty only when a proposal is ready to land.
- Reference search keeps serving the previous index while a large import is built in the background, and project instructions and library entries are capped with a visible truncation note instead of flooding a request.
