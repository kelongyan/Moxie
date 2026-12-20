import type { WritingBriefLabels } from "./composer-types";
import { EMPTY_BRIEF, type WritingBrief } from "./writing-brief";

/** The writing brief's fields: audience, length, tone, format, and whether
 *  an outline comes first. */
export function WritingBriefPanel({
  labels,
  brief,
  onChange,
  onClose,
}: {
  labels: WritingBriefLabels;
  brief: WritingBrief;
  onChange: (brief: WritingBrief) => void;
  onClose: () => void;
}) {
  const textField = (
    key: "audience" | "length" | "tone" | "format",
    label: string,
  ) => (
    <label className="writing-brief-field" key={key}>
      <span>{label}</span>
      <input
        type="text"
        value={brief[key]}
        onChange={(e) => onChange({ ...brief, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <div className="writing-brief" role="group" aria-label={labels.title}>
      <div className="writing-brief-fields">
        {textField("audience", labels.audience)}
        {textField("length", labels.length)}
        {textField("tone", labels.tone)}
        {textField("format", labels.format)}
      </div>
      <label className="writing-brief-outline">
        <input
          type="checkbox"
          className="ui-check"
          checked={brief.outlineFirst}
          onChange={(e) =>
            onChange({ ...brief, outlineFirst: e.target.checked })
          }
        />
        <span>
          <strong>{labels.outline}</strong>
          <small>{labels.outlineHint}</small>
        </span>
      </label>
      <div className="writing-brief-actions">
        <span className="writing-brief-hint">{labels.hint}</span>
        <button
          type="button"
          className="inline-chat-action"
          onClick={() => onChange(EMPTY_BRIEF)}
        >
          {labels.clear}
        </button>
        <button
          type="button"
          className="inline-chat-action inline-chat-action-primary"
          onClick={onClose}
        >
          {labels.done}
        </button>
      </div>
    </div>
  );
}
