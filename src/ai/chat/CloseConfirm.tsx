import { useEffect, useRef } from "react";
import { announce } from "../../ui/announce";

export interface CloseConfirmLabels {
  /** Close prompt while edits are pending; "{n}" is how many. */
  closeConfirm: string;
  closeConfirmAccept: string;
  closeConfirmReject: string;
  closeConfirmCancel: string;
}

export function CloseConfirmBar({
  labels,
  pendingCount,
  onAcceptAll,
  onRejectAll,
  onClose,
  onCancel,
}: {
  labels: CloseConfirmLabels;
  pendingCount: number;
  onAcceptAll: () => void;
  onRejectAll: () => void;
  onClose: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const message = labels.closeConfirm.replace("{n}", String(pendingCount));
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    announce(message);
  }, [message]);
  return (
    <div
      ref={ref}
      className="inline-chat-confirm"
      role="group"
      aria-label={message}
      tabIndex={-1}
    >
      <span className="inline-chat-confirm-message">{message}</span>
      <div className="inline-chat-confirm-actions">
        <button
          className="inline-chat-action inline-chat-action-primary"
          onClick={() => {
            onAcceptAll();
            onClose();
          }}
        >
          {labels.closeConfirmAccept}
        </button>
        <button
          className="inline-chat-action"
          onClick={() => {
            onRejectAll();
            onClose();
          }}
        >
          {labels.closeConfirmReject}
        </button>
        <button className="inline-chat-action" onClick={onCancel}>
          {labels.closeConfirmCancel}
        </button>
      </div>
    </div>
  );
}
