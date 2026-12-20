import type { RefObject } from "react";
import type { DocumentSnapshot } from "../doc-markdown";
import type { AgentConversation } from "./useAgentConversation";
import type { AgentRequestOptions } from "./useAgentConversation";
import type { AgentTurn, ChatAttachment, ImageAttachment } from "../types";
import type { ChatComposerHandle } from "./composer-types";
import type { ChatBodyLabels, ChatBodyProps } from "./chat-body-types";
import { useMessageQueue } from "./useChatBodyState";
import {
  attachedFileBlock,
  cursorBlock,
  selectedTextBlock,
} from "./user-message";

/** Sending, queueing and retrying messages for ChatBody. The component keeps
 *  only the rendering; this owns the document snapshot, selection tags and
 *  the queue that waits for an in-flight reply. */
export function useChatBodySending({
  document,
  selectionMarkdown,
  refreshContext,
  conversation,
  labels,
  composer,
  afterSend,
}: {
  document: DocumentSnapshot;
  selectionMarkdown: string | null;
  refreshContext: ChatBodyProps["refreshContext"];
  conversation: Pick<
    AgentConversation,
    "busy" | "send" | "stop" | "retry" | "lastOptions"
  >;
  labels: ChatBodyLabels;
  composer: RefObject<ChatComposerHandle | null>;
  afterSend: (turns: AgentTurn[] | undefined) => void;
}) {
  const { send, stop, retry, busy, lastOptions } = conversation;

  function composeMessage(
    {
      selectionMarkdown: selection,
      cursor,
    }: {
      selectionMarkdown: string | null;
      cursor?: { before: string; after: string } | null;
    },
    message: string,
    attachments: ChatAttachment[],
    includeSelection: boolean,
  ): { message: string; images?: ImageAttachment[] } {
    const tagged =
      selection && includeSelection
        ? `${selectedTextBlock(selection)}\n\n${message}`
        : cursor
          ? `${cursorBlock(cursor.before, cursor.after)}\n\n${message}`
          : message;
    const attachmentBlocks = attachments
      .filter((file) => file.kind === "text")
      .map((file) => attachedFileBlock(file.name, file.content, file.path))
      .join("\n\n");
    return {
      message: attachmentBlocks ? `${attachmentBlocks}\n\n${tagged}` : tagged,
      images: attachments
        .filter((file) => file.kind === "image")
        .map((file) => ({
          name: file.name,
          mime: file.mime,
          dataBase64: file.dataBase64,
        })),
    };
  }

  function dispatchSend(
    buildMessage: (state: {
      document: DocumentSnapshot;
      selectionMarkdown: string | null;
      cursor?: { before: string; after: string } | null;
    }) => { message: string; images?: ImageAttachment[] },
    options: AgentRequestOptions,
  ) {
    void (async () => {
      const latest = refreshContext ? await refreshContext() : null;
      const state = latest ?? { document, selectionMarkdown };
      const { message, images } = buildMessage(state);
      afterSend(
        await send(state.document, message, images, {
          ...options,
          focusHeading: latest?.focusHeading ?? null,
        }),
      );
    })();
  }

  const queueState = useMessageQueue(busy, async (next) => {
    const latest = refreshContext ? await refreshContext() : null;
    const turns = await send(
      latest?.document ?? document,
      next.message,
      next.images,
      { ...next.options, focusHeading: latest?.focusHeading ?? null },
    );
    afterSend(turns);
    return turns;
  });
  const { queue, setQueue, queuePaused, setQueuePaused, nextQueued } =
    queueState;

  function handleSend(
    typedMessage: string,
    attachments: ChatAttachment[],
    includeSelection: boolean,
    options: AgentRequestOptions,
    typed: string = typedMessage,
  ) {
    const compose = (state: {
      selectionMarkdown: string | null;
      cursor?: { before: string; after: string } | null;
    }) => composeMessage(state, typedMessage, attachments, includeSelection);
    if (!busy && queue.length === 0 && !queueState.sendingQueued.current) {
      dispatchSend(compose, options);
      return;
    }
    void (async () => {
      const latest = refreshContext ? await refreshContext() : null;
      const composed = compose(latest ?? { selectionMarkdown });
      const id = nextQueued.current++;
      setQueue((now) => [...now, { id, typed, ...composed, options }]);
    })();
  }

  function stopAll() {
    if (queue.length > 0)
      composer.current?.restore(queue.map((item) => item.typed).join("\n\n"));
    setQueue([]);
    setQueuePaused(false);
    stop();
  }

  function handleRelocate(proposal: { text?: string }) {
    dispatchSend(
      () => ({
        message: labels.relocateRequest.replace("{text}", proposal.text ?? ""),
      }),
      { mode: "write", webSearch: false },
    );
  }

  function handleContinue() {
    dispatchSend(
      () => ({ message: labels.continueRequest }),
      lastOptions() ?? { mode: "write", webSearch: false },
    );
  }

  function handleRetry() {
    void (async () => {
      afterSend(await retry());
    })();
  }

  return {
    queue,
    setQueue,
    queuePaused,
    setQueuePaused,
    handleSend,
    stopAll,
    handleRelocate,
    handleContinue,
    handleRetry,
  };
}
