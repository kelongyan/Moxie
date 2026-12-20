import { useEffect, useRef, type RefObject } from "react";

export type UpdateFocusTarget = "cancel" | "dialog" | "primary";
export type UpdateOperation = AbortController | "install" | null;

/** Owns the dialog's abortable operation and moves focus to the control
 *  that replaced the one just pressed. */
export function useUpdateDialogController(
  open: boolean,
  focusTarget: UpdateFocusTarget,
  modalRef: RefObject<HTMLDivElement | null>,
) {
  const operation = useRef<UpdateOperation>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  useEffect(
    () => () => {
      if (operation.current instanceof AbortController)
        operation.current.abort();
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    const target =
      focusTarget === "cancel"
        ? cancelRef.current
        : focusTarget === "dialog"
          ? modalRef.current
          : primaryRef.current;
    target?.focus();
  }, [open, focusTarget, modalRef]);

  return { operation, cancelRef, primaryRef };
}
