import type { StreamEvent } from "../../platform/ipc";
import type { SentBlock } from "../doc-blocks";
import type { EditProposal } from "../types";
import { isProposalTool } from "../chat/proposal";
import { noteBegunPicture, withBegunPictures } from "./generated-images";
import type { ProposalCanvas } from "./proposal-display";
import { drawn, perCall, typewriter } from "./proposal-display";
import { isRefusal } from "./proposal-status";
import { ProposalStream } from "./proposal-stream";
import type { SelectionTarget } from "./usePendingEdits";

/** One proposal a stream placed in the document. */
export interface StreamArrival {
  callId: string;
  proposal: EditProposal;
  streaming?: boolean;
  stopped?: boolean;
}

export interface StreamHost {
  stream: ProposalStream;
  handle: (event: StreamEvent) => void;
  /** Releases the display's timers when the editor unmounts. */
  dispose: () => void;
}

/**
 * One conversation's proposal stream: its own drafts, target and supersede
 * flag, so the panel and Quick Ask writing at once never finish or redirect
 * each other's proposals.
 */
export function makeStreamHost({
  target,
  supersede,
  addPreviews,
  discard,
  animated,
  blocksNow,
}: {
  target: { readonly current: SelectionTarget | null };
  supersede: { readonly current: boolean };
  addPreviews: (
    proposals: StreamArrival[],
    target: SelectionTarget | null,
    supersede?: { current: boolean },
  ) => void;
  discard: (callId: string) => void;
  animated: () => boolean;
  blocksNow: () => SentBlock[];
}): StreamHost {
  // Pictures written into the text show as their frames.
  const canvas: ProposalCanvas = {
    text: withBegunPictures,
    show: (callId, proposal, streaming, stopped) =>
      addPreviews(
        [
          {
            callId,
            proposal: {
              ...proposal,
              text: withBegunPictures(callId, proposal.text ?? ""),
            },
            streaming: streaming || undefined,
            stopped: stopped || undefined,
          },
        ],
        target.current,
        supersede,
      ),
    discard,
  };
  const stream = new ProposalStream(
    perCall({ typewriter: typewriter(canvas), drawn: drawn(canvas) }, animated),
    blocksNow,
  );
  const handle = (event: StreamEvent) => {
    // A picture written into a proposal's text is being made: show its frame.
    if (event.type === "picture") {
      noteBegunPicture(event.callId, event.line, event.id, {
        width: event.width,
        height: event.height,
      });
      return;
    }
    // A garbled step is asked for again: drop its drafts, as on failure.
    if (event.type === "retry") {
      stream.finish("failed");
      return;
    }
    if (event.type === "turn" && event.turn.kind === "ToolResult")
      stream.result(event.turn.call_id, isRefusal(event.turn.output));
    else if (event.type === "toolStart")
      stream.toolStart(event.callId, event.name);
    else if (event.type === "toolArgsDelta")
      stream.argsDelta(event.callId, event.delta);
    else if (
      event.type === "turn" &&
      event.turn.kind === "ToolCall" &&
      isProposalTool(event.turn.name)
    )
      stream.finalCall(event.turn.call_id, event.turn.arguments);
  };
  return { stream, handle, dispose: () => stream.dispose() };
}
