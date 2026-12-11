import type { ComponentType } from "react";
import type { TextKey } from "../i18n/strings";
import type { PanelMode } from "../prefs/settings-values";
import { ResearchModeIcon, ReviewModeIcon, WriteModeIcon } from "../ui/icons";

/** What each of Moxie AI's modes is called and says, in one place: the
 *  composer's picker, the AI panel's empty state and the modes offered in
 *  Settings all read it. What a mode may do is Rust's
 *  (`agent::AgentMode`, `tools::EVERY_MODE`…). */
export const MODES: Record<
  PanelMode,
  { label: TextKey; hint: TextKey; empty: TextKey; icon: ComponentType }
> = {
  write: {
    label: "agentModeWrite",
    hint: "agentModeWriteHint",
    empty: "agentPanelEmptyWrite",
    icon: WriteModeIcon,
  },
  review: {
    label: "agentModeReview",
    hint: "agentModeReviewHint",
    empty: "agentPanelEmptyReview",
    icon: ReviewModeIcon,
  },
  research: {
    label: "agentModeResearch",
    hint: "agentModeResearchHint",
    empty: "agentPanelEmptyResearch",
    icon: ResearchModeIcon,
  },
};
