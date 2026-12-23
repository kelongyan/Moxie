import { useEditorPane, useReviewBar } from "./useReviewBar";
import { useIllustrateParagraph } from "./useIllustrateParagraph";
import { usePaperWriter } from "./usePaperWriter";
import type { EditorSetup } from "./useEditorSetup";
import type { EditorChat } from "./useEditorChat";
import { useRevisionAnnouncements } from "../ai/revision/useRevisionAnnouncements";
import { useReviewNotes } from "../ai/margin/useReviewNotes";
import type { Settings } from "../prefs/SettingsContext";
import type { Strings } from "../i18n/strings";

/**
 * Reviewing one tab's document: the review bar, announcements, the margin's
 * notes and changes, and illustrating a paragraph.
 */
export function useEditorReview({
  setup,
  chat,
  filePath,
  isActive,
  phone,
  settings,
  t,
}: {
  setup: EditorSetup;
  chat: EditorChat;
  filePath: string | null;
  isActive: boolean;
  phone: boolean;
  settings: Settings;
  t: Strings;
}) {
  const { run, inlineChat } = setup;
  const { pendingEdits, conversation, quickConversation, agentPanel } = chat;
  const pane = useEditorPane();
  const bar = useReviewBar({
    run,
    pendingEdits,
    isActive,
    phone,
    quickAskVisible: inlineChat.visible,
    panelContainer: chat.panelContainer,
    agentPanel,
  });

  useRevisionAnnouncements({
    active: isActive,
    stops: pendingEdits.reviewStops.length,
    streaming: pendingEdits.reviewStreaming,
    position: pendingEdits.stopIndex,
    t,
    lang: settings.language,
  });

  const notes = useReviewNotes({
    run,
    reviewNotesRef: setup.reviewNotesRef,
    noMarginRef: setup.noMarginRef,
    conversation,
    quickConversation,
    pendingEdits,
    revisionDisplay: settings.revisionDisplay,
    agentPanel,
    t,
    showAiNotice: setup.notice.showAiNotice,
    filePath,
  });

  const illustrateParagraph = useIllustrateParagraph({
    run,
    proposals: chat.proposals,
    agentPanel,
    t,
  });

  const writePaper = usePaperWriter({
    run,
    conversation,
    storePicture: chat.proposals.storePicture,
    agentPanel,
    settings,
    filePath,
    isActive,
    t,
  });

  return {
    ...pane,
    ...bar,
    notes,
    illustrateParagraph,
    writePaper,
  };
}

export type EditorReview = ReturnType<typeof useEditorReview>;
