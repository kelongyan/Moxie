import { useEffect, useId, useState } from "react";
import type { Strings } from "../../i18n/strings";
import { auth, type CustomEndpointConfig } from "../../platform/ipc";
import { explainError } from "../../utils/error-explain";
import { useLatest } from "../../utils/hooks/useLatest";
import {
  mergeModelChoices,
  reconcileSavedModels,
} from "../../ai/custom-models";
import { MaskedKeyInput, VERBATIM_INPUT } from "./controls";
import {
  CustomModelSelection,
  type ModelChoice,
} from "./custom-model-selection";
import { useSettingsIndexing } from "../indexing";

interface EndpointDraft {
  baseUrl: string;
  apiKey: string;
  choices: ModelChoice[];
}

function draftFrom(config: CustomEndpointConfig | null): EndpointDraft {
  return {
    baseUrl: config?.base_url ?? "",
    apiKey: "",
    choices: (config?.models ?? []).map((model) => ({
      ...model,
      selected: true,
    })),
  };
}

/** The saved key belongs to a URL, with trailing slashes ignored as in Rust. */
function sameEndpoint(a: string, b: string): boolean {
  const norm = (url: string) => url.trim().replace(/\/+$/, "");
  return norm(a) === norm(b);
}

export function CustomProviderPanel({ t }: { t: Strings }) {
  const urlField = useId();
  const [config, setConfig] = useState<CustomEndpointConfig | null>(null);
  const [draft, setDraft] = useState(() => draftFrom(null));
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<{
    error: boolean;
    text: string;
  } | null>(null);
  const strings = useLatest(t);
  const indexing = useSettingsIndexing();

  useEffect(() => {
    if (indexing) return;
    let live = true;
    void auth.customEndpointStatus().then(
      (saved) => {
        if (!live) return;
        setConfig(saved);
        setDraft(draftFrom(saved));
        setBusy(false);
      },
      (err) => {
        if (!live) return;
        setMessage({ error: true, text: explainError(err, strings.current) });
        setBusy(false);
      },
    );
    return () => {
      live = false;
    };
  }, [strings, indexing]);

  const baseUrl = draft.baseUrl.trim();
  const apiKey = draft.apiKey.trim() || null;
  const keySaved =
    !!config?.has_api_key && sameEndpoint(config.base_url, baseUrl);
  const models = draft.choices.flatMap(({ id, alias, selected }) =>
    selected ? [{ id, alias: alias?.trim() || null }] : [],
  );

  // Serialise the operations so a response can't be applied to another URL
  // or overwrite edits made while a request for the previous draft ran.
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch (err) {
      setMessage({ error: true, text: explainError(err, t) });
    } finally {
      setBusy(false);
    }
  }

  function changeUrl(url: string) {
    setDraft((current) => ({
      ...current,
      baseUrl: url,
      choices: sameEndpoint(url, current.baseUrl)
        ? current.choices
        : draftFrom(
            config && sameEndpoint(url, config.base_url) ? config : null,
          ).choices,
    }));
    setMessage(null);
  }

  async function fetchModels() {
    const list = await auth.fetchCustomModels(baseUrl, apiKey);
    setDraft((current) => ({
      ...current,
      choices: mergeModelChoices(current.choices, list),
    }));
    if (!list.length) setMessage({ error: false, text: t.customNoModels });
  }

  async function testConnection() {
    await auth.testCustomEndpoint(baseUrl, apiKey);
    setMessage({ error: false, text: t.customTestSuccess });
  }

  async function save() {
    const saved = await auth.setCustomEndpoint(baseUrl, apiKey, models);
    setConfig(saved);
    // Keep the fetched catalog open for further changes, but clear the key
    // and take the backend's trimmed aliases and deduplicated list.
    setDraft((current) => ({
      baseUrl: saved.base_url,
      apiKey: "",
      choices: reconcileSavedModels(current.choices, saved.models),
    }));
    setMessage({ error: false, text: t.customModelsSaved });
  }

  async function clear() {
    await auth.clearCustomEndpoint();
    setConfig(null);
    setDraft(draftFrom(null));
  }

  return (
    <fieldset
      className="custom-provider-fields"
      disabled={busy}
      aria-busy={busy}
    >
      {message && (
        <div
          className={message.error ? "settings-error" : "settings-success"}
          role={message.error ? "alert" : "status"}
        >
          {message.text}
        </div>
      )}
      <div className="settings-field">
        <label className="settings-field-label" htmlFor={urlField}>
          {t.customBaseUrlLabel}
        </label>
        <input
          id={urlField}
          type="text"
          inputMode="url"
          {...VERBATIM_INPUT}
          className="settings-text-input"
          placeholder={t.customBaseUrlPlaceholder}
          value={draft.baseUrl}
          onChange={(e) => changeUrl(e.target.value)}
        />
      </div>
      <div className="settings-field">
        <span className="settings-field-label">{t.customApiKeyLabel}</span>
        <MaskedKeyInput
          className="settings-text-input"
          label={t.customApiKeyLabel}
          placeholder={keySaved ? t.customApiKeySaved : t.apiKeyPlaceholder}
          value={draft.apiKey}
          onChange={(value) => {
            setDraft((current) => ({ ...current, apiKey: value }));
            setMessage(null);
          }}
        />
      </div>
      <CustomModelSelection
        // Reset the search and the manual ID when switching endpoints.
        key={baseUrl.replace(/\/+$/, "")}
        t={t}
        choices={draft.choices}
        onChange={(choices) => {
          setDraft((current) => ({ ...current, choices }));
          setMessage(null);
        }}
        onFetch={() => void run(fetchModels)}
        canFetch={!!baseUrl}
      />
      <div className="custom-actions-row">
        <button
          type="button"
          className="text-button settings-inline-button"
          onClick={() => void run(testConnection)}
          disabled={!baseUrl}
        >
          {t.customTestConnection}
        </button>
        <button
          type="button"
          className="text-button settings-inline-button"
          onClick={() => void run(save)}
          disabled={!baseUrl || !models.length}
        >
          {t.customSave}
        </button>
        {config && (
          <button
            type="button"
            className="text-button settings-inline-button"
            onClick={() => void run(clear)}
          >
            {t.apiKeyClear}
          </button>
        )}
      </div>
    </fieldset>
  );
}
