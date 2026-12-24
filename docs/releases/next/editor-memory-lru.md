### Improved

- Finished AI conversations no longer keep their document's editor permanently in memory. Background editors are released by a small LRU cache and after five minutes hidden, while editors that are still writing, reviewing proposals, or are unsaved drafts stay loaded. Unsaved edits are flushed before an editor is released.
