import { useFollowBottom } from "./useFollowBottom";
import { pictureSrc } from "../revision/generated-images";
import { MessageQueue } from "./MessageQueue";
import { useRef } from "react";
import type { AgentTurn } from "../types";
import { ChatMessages } from "./ChatMessages";
import { ErrorRow } from "./ErrorRow";
import { ThinkingIndicator } from "./ThinkingIndicator";
import { ChatComposer, type ChatComposerHandle } from "./ChatComposer";
import { MarkdownText } from "../MarkdownText";
import { QuickAskPendingBar } from "./quick-ask/QuickAskPendingBar";
import { quickSummary } from "./quick-summary";
import { usePhoneLayout } from "../../ui/usePhoneLayout";
import { Presence, PresenceDiv } from "../../ui/usePresence";
import { scrollBehavior } from "../../ui/motion";
import { type ChatBodyProps, proposalsFromTurns } from "./chat-body-types";
import {
  useQuickExpanded,
  useRevealedStream,
  useStreamedProposals,
} from "./useChatBodyState";
import { useChatBodySending } from "./useChatBodySending";
export {
  type ChatBodyLabels,
  type ChatBodyProps,
  proposalsFromTurns,
  quickReplyExpands,
} from "./chat-body-types";

export function ChatBody({
  document,
  selectedText,
  selectionIsPicture = false,
  selectionMarkdown,
  docPath,
  workspaceRoot,
  conversation,
  defaultMode,
  emptyDocument = false,
  tourMode,
  defaultWebSearch,
  labels,
  proposalStatus,
  pendingCount,
  onProposals,
  onAcceptProposal,
  proposalSentences,
  onDecideSentence,
  onRevealProposal,
  pendingBar = true,
  onLocateText,
  noteNumber,
  onRejectProposal,
  onAcceptAll,
  onRejectAll,
  onEscape,
  onModeChange,
  onResearch,
  kind,
  kinds,
  composerRef,
  footer,
  fillHeight,
  variant = "full",
  refreshContext,
  onRevealPending,
  quickReview,
  dockActions,
  selectionChip,
}: ChatBodyProps) {
  // A selection that is one picture has no text, so the chip shows the
  // picture's description (or its Markdown) and says so.
  const pictureMarkdown =
    pictureSrc(selectionMarkdown ?? "") !== null ? selectionMarkdown : null;
  const selectedPictureText = pictureMarkdown
    ? /^!\[([^\]]*)\]/.exec(pictureMarkdown.trim())?.[1] || pictureMarkdown
    : null;
  const phone = usePhoneLayout();
  const { history, streaming: received, busy, error, retryable } = conversation;
  const streaming = useRevealedStream(received);
  const follow = useFollowBottom(streaming);
  const listRef = follow.ref;
  const { quickExpanded, toggleQuickExpanded } = useQuickExpanded(
    variant,
    busy,
    history,
    conversation.conversationId,
  );

  useStreamedProposals(streaming, onProposals);

  function afterSend(newTurns: AgentTurn[] | undefined) {
    const proposals = proposalsFromTurns(newTurns ?? []);
    if (proposals.length > 0) onProposals(proposals);
    follow.stick();
    requestAnimationFrame(() => {
      listRef.current?.scrollTo({
        top: listRef.current.scrollHeight,
        behavior: scrollBehavior(),
      });
    });
  }

  const ownComposer = useRef<ChatComposerHandle>(null);
  const composer = composerRef ?? ownComposer;
  const {
    queue,
    setQueue,
    queuePaused,
    setQueuePaused,
    handleSend,
    stopAll,
    handleRelocate,
    handleContinue,
    handleRetry,
  } = useChatBodySending({
    document,
    selectionMarkdown,
    refreshContext,
    conversation,
    labels,
    composer,
    afterSend,
  });

  const showMessages = history.length > 0 || busy || !!error || !!fillHeight;

  // Quick Ask's one line: its reply, its question, what it is doing.
  const quick =
    variant === "quick" ? quickSummary(history, streaming, busy, labels) : null;
  const summaryText = quick?.summaryText ?? null;
  const promptText = quick?.promptText ?? null;
  const quickHasMore = quick?.hasMore ?? false;
  const quickActivity = quick?.activity ?? null;

  return (
    <>
      {variant === "quick"
        ? (busy || error || summaryText) && (
            <div
              className={`quick-ask-status${quickExpanded ? " quick-ask-status-expanded" : ""}`}
            >
              {!quickExpanded && error && (
                <ErrorRow
                  error={error}
                  retryLabel={labels.retry}
                  onRetry={retryable ? handleRetry : null}
                  explanations={labels.aiErrors}
                />
              )}
              {!quickExpanded && promptText && (
                <div className="quick-ask-prompt" title={promptText}>
                  {promptText}
                </div>
              )}
              {!quickExpanded && !error && summaryText && (
                <div className="quick-ask-summary-row">
                  <div className="quick-ask-summary">
                    <MarkdownText text={summaryText} />
                  </div>
                </div>
              )}
              {!quickExpanded && !error && busy && !summaryText && (
                <ThinkingIndicator
                  label={quickActivity ?? labels.thinking}
                  waitedFor={labels.waitedFor}
                />
              )}
              {quickExpanded && (
                <div
                  className="quick-ask-transcript"
                  ref={listRef}
                  onScroll={follow.onScroll}
                >
                  <ChatMessages
                    proposalActions={false}
                    history={history}
                    streaming={streaming}
                    thoughts={conversation.thoughts}
                    busy={busy}
                    error={error}
                    selectedText={selectedText}
                    labels={labels}
                    proposalStatus={proposalStatus}
                    onAcceptProposal={onAcceptProposal}
                    proposalSentences={proposalSentences}
                    onDecideSentence={onDecideSentence}
                    onRevealProposal={onRevealProposal}
                    onLocateText={onLocateText}
                    noteNumber={noteNumber}
                    onRejectProposal={onRejectProposal}
                    onRelocateProposal={handleRelocate}
                    canRetry={!!retryable}
                    onRetry={handleRetry}
                    onContinue={handleContinue}
                    docPath={docPath}
                  />
                </div>
              )}
              {(quickExpanded || quickHasMore) && (
                <button
                  type="button"
                  className="agent-proposal-link quick-ask-more"
                  aria-expanded={quickExpanded}
                  onClick={toggleQuickExpanded}
                >
                  {quickExpanded ? labels.collapseInline : labels.expandInline}
                </button>
              )}
            </div>
          )
        : showMessages && (
            <div
              className="inline-chat-messages"
              ref={listRef}
              onScroll={follow.onScroll}
            >
              <ChatMessages
                history={history}
                streaming={streaming}
                thoughts={conversation.thoughts}
                busy={busy}
                error={error}
                selectedText={selectedText}
                labels={labels}
                proposalStatus={proposalStatus}
                onAcceptProposal={onAcceptProposal}
                proposalSentences={proposalSentences}
                onDecideSentence={onDecideSentence}
                onRevealProposal={onRevealProposal}
                onLocateText={onLocateText}
                noteNumber={noteNumber}
                onRejectProposal={onRejectProposal}
                onRelocateProposal={handleRelocate}
                canRetry={!!retryable}
                onRetry={handleRetry}
                onContinue={handleContinue}
                docPath={docPath}
              />
            </div>
          )}
      {variant === "quick" ? (
        quickReview && (
          <QuickAskPendingBar
            total={pendingCount}
            focusIndex={quickReview.focusIndex}
            onFocusNext={quickReview.onFocusNext}
            onFocusPrevious={quickReview.onFocusPrevious}
            onAcceptFocused={quickReview.onAcceptFocused}
            onRejectFocused={quickReview.onRejectFocused}
            onAcceptAll={onAcceptAll}
            onRejectAll={onRejectAll}
            labels={labels}
          />
        )
      ) : (
        // Rises from the composer's edge with the first undecided edit
        // and goes back down after the last.
        <Presence show={pendingBar && pendingCount > 0} exitMs={150}>
          {pendingBar && pendingCount > 0 && (
            <PresenceDiv className="inline-chat-pending-bar">
              <span className="inline-chat-pending-count">
                {labels.pendingSummary.replace("{n}", String(pendingCount))}
              </span>
              <div className="inline-chat-pending-actions">
                {onRevealPending && (
                  <button
                    className="inline-chat-action"
                    onClick={onRevealPending}
                  >
                    {labels.pendingReveal}
                  </button>
                )}
                {/* With one edit its own card has Accept and Reject. */}
                {pendingCount > 1 && (
                  <>
                    <button
                      className="inline-chat-action"
                      onClick={onAcceptAll}
                    >
                      {labels.proposalAcceptAll}
                    </button>
                    <button
                      className="inline-chat-action"
                      onClick={onRejectAll}
                    >
                      {labels.proposalRejectAll}
                    </button>
                  </>
                )}
              </div>
            </PresenceDiv>
          )}
        </Presence>
      )}
      <MessageQueue
        queue={queue}
        paused={queuePaused}
        labels={labels}
        onEdit={(id) => {
          const item = queue.find((q) => q.id === id);
          setQueue((now) => now.filter((q) => q.id !== id));
          if (item) composer.current?.restore(item.typed);
        }}
        onRemove={(id) => setQueue((now) => now.filter((q) => q.id !== id))}
        onContinue={() => setQueuePaused(false)}
      />
      <ChatComposer
        handle={composer}
        suggestions={conversation.suggestions}
        docPath={docPath}
        workspaceRoot={workspaceRoot}
        conversation={conversation.conversationId}
        selectedText={selectedPictureText ?? selectedText}
        selectionIsPicture={selectionIsPicture || selectedPictureText !== null}
        busy={busy}
        labels={labels}
        defaultMode={defaultMode}
        freshDocument={emptyDocument}
        carryMode={variant !== "quick"}
        tourMode={tourMode}
        selectionChip={selectionChip}
        selectionPerMessage={variant !== "quick"}
        compact={variant === "quick"}
        focusOnOpen={variant === "quick" || !phone}
        dockActions={dockActions}
        switchModels={variant !== "quick"}
        defaultWebSearch={defaultWebSearch}
        onSend={handleSend}
        onStop={stopAll}
        onEscape={onEscape ?? (() => {})}
        onModeChange={onModeChange}
        onResearch={onResearch}
        kind={kind}
        kinds={kinds}
      />
      {footer}
    </>
  );
}
