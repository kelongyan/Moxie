import { useEffect, useState } from "react";
import "./notices.css";

/** Short notes at the bottom of the window that go by themselves:
 *  information without stopping the user. Shown by the one NoticeHost App
 *  mounts. */

interface Notice {
  id: number;
  text: string;
}

/** How long a note stays: long enough to read a line. */
const NOTICE_MS = 4500;
/** At most this many at once; the oldest gives way. */
const MAX_SHOWN = 3;

let nextId = 1;
let notices: Notice[] = [];
const listeners = new Set<(notices: Notice[]) => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function publish() {
  for (const listener of listeners) listener(notices);
}

function remove(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  notices = notices.filter((n) => n.id !== id);
  publish();
}

/** Removes a note after `ms`; a pointer resting on it holds it (hold). */
function arm(id: number, ms: number) {
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => remove(id), ms),
  );
}

function hold(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
}

/** What a note has left once the pointer moves off it. */
const AFTER_HOLD_MS = 1500;

export function showNotice(text: string): void {
  // Said again while showing: the one note stays, its time starts over.
  const same = notices.find((n) => n.text === text);
  const id = same?.id ?? nextId++;
  if (!same) {
    notices = [...notices, { text, id }];
    if (notices.length > MAX_SHOWN) remove(notices[0].id);
    publish();
  }
  arm(id, NOTICE_MS);
}

/** Mounted once per window, by App. */
export function NoticeHost() {
  const [shown, setShown] = useState<Notice[]>(notices);
  useEffect(() => {
    listeners.add(setShown);
    return () => {
      listeners.delete(setShown);
    };
  }, []);
  if (!shown.length) return null;
  return (
    <div className="notice-stack" role="status" aria-live="polite">
      {shown.map((notice) => (
        <div
          key={notice.id}
          className="notice floating-surface"
          onMouseEnter={() => hold(notice.id)}
          onMouseLeave={() => arm(notice.id, AFTER_HOLD_MS)}
        >
          {notice.text}
        </div>
      ))}
    </div>
  );
}
