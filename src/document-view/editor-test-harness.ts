import { Editor, defaultValueCtx, rootCtx } from "@milkdown/kit/core";
import { withEditorExtensions } from "./editor-extensions";
import { configureEditorRoot } from "../editor/editor-extensions";
import { loadSettings, type Settings } from "../prefs/SettingsContext";
import { resolveStrings } from "../i18n/strings";

/** Mounts an editor built for a fresh root through the chain
 *  MilkdownEditor builds, with no-op answers, and returns it. */
async function mount(
  make: (root: HTMLElement) => Editor,
  settings: Settings,
): Promise<Editor> {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const editor = withEditorExtensions(
    make(root),
    { current: settings },
    { current: null },
    {
      onAccept() {},
      onReject() {},
      onPreviewsChange() {},
      getFocusedCallId: () => null,
      onDecide() {},
      getFocusedSentence: () => null,
    },
    { onMount() {}, onUnmount() {} },
    () => "",
    async () => null,
  );
  await editor.create();
  return editor;
}

// Test-only: the full editor chain MilkdownEditor builds, mounted in jsdom
// with no-op callbacks, for tests that need real parsing and serializing.
// Callers destroy what they create. `settings` overrides the stored ones.
export async function createTestEditor(
  markdown: string,
  settings: Partial<Settings> = {},
): Promise<Editor> {
  return mount(
    (root) =>
      Editor.make().config((ctx) => {
        ctx.set(rootCtx, root);
        ctx.set(defaultValueCtx, markdown);
      }),
    { ...loadSettings(), ...settings },
  );
}

/**
 * `createTestEditor` with the configuration `useMoxieEditor` gives the real
 * window, including lazy-block node views, for tests that measure what the
 * window's DOM does. Kept separate so tests of the bare editor are unchanged.
 */
export async function createRealConfiguredEditor(
  markdown: string,
  settings: Partial<Settings> = {},
): Promise<Editor> {
  const current = { ...loadSettings(), ...settings };
  return mount(
    (root) =>
      Editor.make().config((ctx) => {
        configureEditorRoot(
          ctx,
          root,
          markdown,
          () => resolveStrings(current.language).editorLabel,
        );
      }),
    current,
  );
}
