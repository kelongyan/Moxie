import { expect, test, type Page } from "@playwright/test";
import { mockInvoke, openApp, pasteMarkdown } from "./helpers";

/**
 * The AI's first writing into an empty document: it lands as it is written,
 * without an Accept step. These cover what must not land: a stopped draft,
 * text the writer changed meanwhile, and anything the writer must decide.
 */

const composer = (page: Page) => page.locator(".agent-panel-view textarea");
const editor = '[data-active-tab="true"] .ProseMirror';
const accept = (page: Page) =>
  page.locator(".agent-proposal-actions .inline-chat-action-primary").last();
const acceptRevision = (page: Page) =>
  page
    .getByRole("toolbar", { name: "Revision" })
    .getByRole("button", { name: "Accept" });

async function openPanel(page: Page) {
  await openApp(page, {
    settings: { language: "en" },
    storage: { "moxie-agent-panel-open": "1" },
  });
}

async function send(page: Page, message: string) {
  await composer(page).fill(message);
  await composer(page).press("Enter");
}

/** Answers `ai_agent_message` with one propose_edit call whose arguments have
 *  fully streamed but whose turns, and so its completion, are held until the
 *  test finishes or cancels the request. */
async function holdStreamedProposal(page: Page, args: object) {
  await page.evaluate((payload) => {
    type Send = (event: unknown) => void;
    const w = window as unknown as {
      __finishStream?: () => void;
      __cancelStream?: () => void;
      __agentMessages?: { history: unknown[]; message: string }[];
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args?: unknown) => Promise<unknown>;
      };
    };
    const original = w.__TAURI_INTERNALS__.invoke;
    const callArgs = JSON.stringify(payload);
    w.__TAURI_INTERNALS__.invoke = (cmd, args) => {
      if (cmd === "ai_cancel") {
        w.__cancelStream?.();
        return Promise.resolve(null);
      }
      if (cmd !== "ai_agent_message") return original(cmd, args);
      const { message, onEvent, history } = args as {
        message: string;
        history: unknown[];
        onEvent?: { onmessage?: Send };
      };
      w.__agentMessages = [...(w.__agentMessages ?? []), { history, message }];
      const send: Send = (event) => onEvent?.onmessage?.(event);
      send({ type: "toolStart", callId: "e1", name: "propose_edit" });
      send({ type: "toolArgsDelta", callId: "e1", delta: callArgs });
      return new Promise((resolve, reject) => {
        w.__cancelStream = () => reject("cancelled");
        w.__finishStream = () => {
          const turns = [
            {
              kind: "ToolCall",
              call_id: "e1",
              name: "propose_edit",
              arguments: callArgs,
            },
            { kind: "ToolResult", call_id: "e1", output: "Edit proposed" },
            { kind: "Assistant", text: "Started it." },
          ];
          for (const turn of turns) send({ type: "turn", turn });
          resolve([{ kind: "User", text: message }, ...turns]);
        };
      });
    };
  }, args);
}

test("a stopped writing into an empty document stays a proposal", async ({
  page,
}) => {
  await openPanel(page);
  await holdStreamedProposal(page, {
    action: "append",
    text: "The keeper woke before dawn.",
  });
  await send(page, "Start a story about a lighthouse");
  const proposal = page.locator(`${editor} .pending-insert`);
  await expect(proposal).toContainText("The keeper woke before dawn.");
  await expect(page.locator(".inline-chat-send")).toHaveText("Stop");
  await page.locator(".inline-chat-send").click();
  // It was stopped before its call completed: it keeps its Accept, and
  // nothing lands on its own.
  await expect(acceptRevision(page)).toBeVisible();
  await expect(proposal).toHaveCount(1);
  await acceptRevision(page).click();
  await expect(proposal).toHaveCount(0);
  await expect
    .poll(() =>
      page
        .locator(`${editor} p`)
        .allTextContents()
        .then((t) => t.filter(Boolean)),
    )
    .toEqual(["The keeper woke before dawn."]);
  // The next request's history keeps the stopped call and its result, so the
  // model knows about the proposal the user saw - and no call dangles.
  await send(page, "What next?");
  const history = await page.evaluate(() => {
    const calls = (
      window as unknown as {
        __agentMessages?: { history: unknown[] }[];
      }
    ).__agentMessages;
    return calls?.at(-1)?.history ?? [];
  });
  const turns = history as {
    kind: string;
    call_id?: string;
    name?: string;
    arguments?: string;
    output?: string;
  }[];
  const calls = turns.filter((t) => t.kind === "ToolCall");
  const results = turns.filter((t) => t.kind === "ToolResult");
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ call_id: "e1", name: "propose_edit" });
  expect(calls[0].arguments).toContain("The keeper woke before dawn.");
  expect(results).toHaveLength(1);
  expect(results[0].call_id).toBe("e1");
  expect(results[0].output).toContain("stopped by the user");
  await page.evaluate(() =>
    (window as unknown as { __finishStream?: () => void }).__finishStream?.(),
  );
});

test("a completed streamed call lands once and is not re-offered after the send returns", async ({
  page,
}) => {
  await openPanel(page);
  await holdStreamedProposal(page, {
    action: "append",
    text: "The keeper woke before dawn.",
  });
  await send(page, "Start a story about a lighthouse");
  await expect
    .poll(() => page.locator(`${editor} .pending-insert`).count())
    .toBe(1);
  // The call completes: its turns arrive, and the turn list is returned.
  await page.evaluate(() =>
    (window as unknown as { __finishStream: () => void }).__finishStream(),
  );
  await expect
    .poll(() =>
      page
        .locator(`${editor} p`)
        .allTextContents()
        .then((t) => t.filter(Boolean)),
    )
    .toEqual(["The keeper woke before dawn."]);
  await expect(page.locator(`${editor} .pending-insert`)).toHaveCount(0);
  await expect(accept(page)).toHaveCount(0);
  // The text is in once, not twice.
  await expect
    .poll(() =>
      page
        .locator(`${editor} p`)
        .allTextContents()
        .then((t) => t.filter(Boolean)),
    )
    .toEqual(["The keeper woke before dawn."]);
});

test("an empty document's first writing takes no focus from the composer", async ({
  page,
}) => {
  await openPanel(page);
  await mockInvoke(page, {
    ai_agent_message: [
      { kind: "User", text: "Write about a lighthouse" },
      {
        kind: "ToolCall",
        call_id: "p1",
        name: "propose_edit",
        arguments: JSON.stringify({
          action: "append",
          text: "The lighthouse keeper woke before dawn and lit the lamp, watching the grey sea until the first boats came home.\n\nThe wind carried salt and rain across the harbour.",
        }),
      },
      { kind: "ToolResult", call_id: "p1", output: "Edit proposed" },
      { kind: "Assistant", text: "Started it." },
    ],
  });
  await send(page, "Write about a lighthouse");
  await composer(page).click();
  await expect(page.locator(`${editor} .pending-insert`)).toHaveCount(0, {
    timeout: 10_000,
  });
  await expect
    .poll(() => page.locator(`${editor} p`).count())
    .toBeGreaterThanOrEqual(1);
  expect(
    await page.evaluate(() => document.activeElement?.tagName ?? null),
  ).toBe("TEXTAREA");
});

test("two appends in one reply both land, in order", async ({ page }) => {
  await openPanel(page);
  await mockInvoke(page, {
    ai_agent_message: [
      { kind: "User", text: "Write a title and a paragraph" },
      {
        kind: "ToolCall",
        call_id: "p1#1",
        name: "propose_edit",
        arguments: JSON.stringify({ action: "append", text: "The Lighthouse" }),
      },
      {
        kind: "ToolCall",
        call_id: "p1#2",
        name: "propose_edit",
        arguments: JSON.stringify({
          action: "append",
          text: "The keeper woke before dawn.",
        }),
      },
      { kind: "ToolResult", call_id: "p1#1", output: "Edit proposed" },
      { kind: "ToolResult", call_id: "p1#2", output: "Edit proposed" },
      { kind: "Assistant", text: "Both are in." },
    ],
  });
  await send(page, "Write a title and a paragraph");
  await expect
    .poll(() =>
      page
        .locator(`${editor} p`)
        .allTextContents()
        .then((t) => t.filter(Boolean)),
    )
    .toEqual(["The Lighthouse", "The keeper woke before dawn."]);
  await expect(page.locator(`${editor} .pending-insert`)).toHaveCount(0);
  await expect(accept(page)).toHaveCount(0);
});

test("typing into the document while the AI writes keeps its text a proposal", async ({
  page,
}) => {
  await openPanel(page);
  await holdStreamedProposal(page, {
    action: "append",
    text: "The keeper woke before dawn.",
  });
  await send(page, "Start a story about a lighthouse");
  const proposal = page.locator(`${editor} .pending-insert`);
  await expect(proposal).toContainText("The keeper woke before dawn.");
  // The writer starts the document themselves while it streams.
  await page.locator(`${editor} p`).first().click();
  await page.keyboard.type("My own opening.");
  await page.evaluate(() =>
    (window as unknown as { __finishStream: () => void }).__finishStream(),
  );
  // The document is no longer empty: the AI text waits for Accept.
  await expect(accept(page)).toBeVisible();
  await expect(proposal).toHaveCount(1);
  await expect
    .poll(() =>
      page
        .locator(`${editor} p`)
        .allTextContents()
        .then((t) => t.filter(Boolean)),
    )
    .toContain("My own opening.");
});

test("a blank document's detached chat window starts in Write", async ({
  page,
}) => {
  const chat = await page.context().newPage();
  await chat.addInitScript(() => {
    (window as unknown as { __devInvokeResults: unknown }).__devInvokeResults =
      {
        take_chat_handoff: {
          editorLabel: "main",
          state: {
            context: {
              document: { markdown: "", blocks: [] },
              selectedText: null,
              selectionMarkdown: null,
              docPath: null,
              docTitle: "Untitled",
              editorLabel: "main",
            },
            conversationId: "c1",
            turns: [],
            statuses: {},
          },
        },
        ai_agent_message: [
          { kind: "User", text: "Write" },
          { kind: "Assistant", text: "Done." },
        ],
      };
  });
  await chat.goto("/?view=chat");
  const box = chat.locator(".chat-window-body textarea");
  await expect(box).toBeVisible();
  await box.fill("Write something");
  await box.press("Enter");
  await expect
    .poll(() =>
      chat.evaluate(() => {
        const calls = (
          window as unknown as {
            __devInvokeCalls?: { cmd: string; mode?: string }[];
          }
        ).__devInvokeCalls;
        return calls?.filter((c) => c.cmd === "ai_agent_message").at(-1)?.mode;
      }),
    )
    .toBe("write");
});

test("a document with text keeps the Settings default mode in the panel", async ({
  page,
}) => {
  await openApp(page, { settings: { language: "en" } });
  await pasteMarkdown(page, "A note of my own.");
  await page.locator('.window-bar-toggle[aria-label="Moxie AI"]').click();
  const picker = page
    .locator(".agent-panel-view")
    .getByRole("combobox", { name: "Mode" });
  await expect(picker.locator(".mode-picker-value")).toHaveText("Review");
});
