import { useId, useState } from "react";
import type { Strings } from "../../i18n/strings";
import type { CustomModelChoice } from "../../ai/custom-models";
import { isImeKeydown } from "../../utils/ime";
import { VERBATIM_INPUT } from "./controls";

export type ModelChoice = CustomModelChoice;

export function CustomModelSelection({
  t,
  choices,
  onChange,
  onFetch,
  canFetch,
}: {
  t: Strings;
  choices: ModelChoice[];
  onChange: (choices: ModelChoice[]) => void;
  onFetch: () => void;
  canFetch: boolean;
}) {
  const heading = useId();
  const [newId, setNewId] = useState("");
  const [query, setQuery] = useState("");
  const manualId = newId.trim();
  const canAdd =
    manualId && !choices.some((m) => m.id === manualId && m.selected);
  // Keep the list simple when all options already fit in the visible rows.
  const showSearch = choices.length > 6;
  const filter = showSearch ? query.trim().toLowerCase() : "";
  const visible = choices.filter((model) =>
    model.id.toLowerCase().includes(filter),
  );

  function update(
    id: string,
    patch: Partial<Pick<ModelChoice, "selected" | "alias">>,
  ) {
    onChange(
      choices.map((model) =>
        model.id === id ? { ...model, ...patch } : model,
      ),
    );
  }

  function add() {
    if (!canAdd) return;
    if (choices.some((m) => m.id === manualId))
      update(manualId, { selected: true });
    else onChange([...choices, { id: manualId, alias: null, selected: true }]);
    setNewId("");
    setQuery("");
  }

  return (
    <div
      className="custom-model-selection"
      role="group"
      aria-labelledby={heading}
    >
      <div className="custom-model-row">
        <span className="settings-field-label" id={heading}>
          {t.customModelsLabel}
        </span>
        <button
          type="button"
          className="text-button settings-inline-button"
          onClick={onFetch}
          disabled={!canFetch}
        >
          {t.customFetchModels}
        </button>
      </div>
      <div className="custom-model-row">
        <input
          type="text"
          {...VERBATIM_INPUT}
          className="settings-text-input"
          aria-label={t.customModelIdLabel}
          placeholder={t.customModelPlaceholder}
          value={newId}
          onChange={(e) => setNewId(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !isImeKeydown(e)) {
              e.preventDefault();
              add();
            }
          }}
        />
        <button
          type="button"
          className="text-button settings-inline-button"
          onClick={add}
          disabled={!canAdd}
        >
          {t.customAddModel}
        </button>
      </div>
      {showSearch && (
        <input
          type="search"
          {...VERBATIM_INPUT}
          className="settings-text-input"
          aria-label={t.customSearchModels}
          placeholder={t.customSearchModels}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {choices.length > 0 && (
        <div className="custom-model-list">
          {visible.length === 0 && (
            <div className="settings-row-hint">{t.customNoModels}</div>
          )}
          {visible.map(({ id, selected, alias }) => (
            <div className="custom-model-option" key={id}>
              <label className="custom-model-check">
                <input
                  type="checkbox"
                  className="ui-check"
                  checked={selected}
                  onChange={(e) => update(id, { selected: e.target.checked })}
                />
                <span>{id}</span>
              </label>
              {selected && (
                <input
                  type="text"
                  className="settings-text-input"
                  aria-label={t.customModelAliasLabel.replace(
                    "{model}",
                    () => id,
                  )}
                  placeholder={t.customModelAliasPlaceholder}
                  value={alias ?? ""}
                  onChange={(e) => update(id, { alias: e.target.value })}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
