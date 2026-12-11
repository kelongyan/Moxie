import { useSettings } from "../../prefs/SettingsContext";
import {
  useProviderCatalog,
  type ProviderCatalogEntry,
} from "../provider-catalog";
import { readFetchedModels } from "../model-info";
import { activeCustomModel, customModelLabel } from "../custom-models";
import {
  localizedLabel,
  useConnectedProviders,
} from "../../settings/sections/provider-connection";

/** The model a provider's chat uses now: the one chosen for it, else its
 *  default. */
export function chatModel(
  entry: ProviderCatalogEntry,
  chosen: Record<string, string>,
): string {
  return (
    chosen[entry.id] || entry.agentDefaultModel || entry.knownModels[0] || ""
  );
}

/** The models to offer for a provider: the one in use first, then the rest
 *  it lists, each once. One with no list of its own (Ollama: whatever is
 *  installed) offers what was last fetched from it, and the model chosen
 *  there only while it is the provider in use: one since removed isn't
 *  offered. */
export function modelChoices(
  entry: ProviderCatalogEntry,
  chosen: Record<string, string>,
  fetched: string[] = [],
  inUse = true,
): string[] {
  const own = entry.knownModels.length > 0 || !!entry.agentDefaultModel;
  const current = own || inUse ? chatModel(entry, chosen) : "";
  return [
    ...new Set([
      current,
      entry.agentDefaultModel ?? "",
      ...entry.knownModels,
      ...(own ? [] : fetched),
    ]),
  ].filter(Boolean);
}

/** Whether there is anything to switch to: more than one model across
 *  the providers that are ready. With one, the composer lists no models. */
export function canSwitchModel(
  groups: { models: readonly unknown[] }[],
): boolean {
  return groups.reduce((n, group) => n + group.models.length, 0) > 1;
}

export interface ModelGroup {
  provider: string;
  label: string;
  models: { id: string; label: string }[];
}

export interface ChatModels {
  /** The model the next message goes to ("" before Settings has one). */
  model: string;
  modelLabel: string;
  provider: string;
  /** The providers ready to use, with their models; empty when there is
   *  nothing to switch to. */
  groups: ModelGroup[];
  /** Sets the chat provider and its model, as Settings does. */
  choose: (provider: string, model: string) => void;
}

/** The composer's models, switched without going to Settings. */
export function useChatModels(): ChatModels {
  const { t, settings, setSettings } = useSettings();
  const catalog = useProviderCatalog();
  const { connected, customEndpoint } = useConnectedProviders(
    catalog,
    settings.aiProvider,
  );
  const active = catalog.find((e) => e.id === settings.aiProvider);
  const ready = catalog.filter(
    (e) =>
      e.id === settings.aiProvider ||
      connected[e.id]?.oauth ||
      connected[e.id]?.apiKey ||
      (e.keyOptional && !e.auth.includes("custom")),
  );
  const chosen = settings.agentModels;
  const customModels = customEndpoint?.models ?? [];
  const current = active?.auth.includes("custom")
    ? activeCustomModel(customModels, chosen[active.id])
    : undefined;
  const model = active?.auth.includes("custom")
    ? (current?.id ?? "")
    : active
      ? chatModel(active, chosen)
      : "";
  // A provider with nothing to offer isn't listed, not even its name.
  const groups = ready
    .map((entry) => ({
      provider: entry.id,
      label: localizedLabel(entry, t),
      models: entry.auth.includes("custom")
        ? customModels.map((m) => ({ id: m.id, label: customModelLabel(m) }))
        : modelChoices(
            entry,
            chosen,
            readFetchedModels(entry.id)?.models,
            entry.id === settings.aiProvider,
          ).map((id) => ({ id, label: id })),
    }))
    .filter((group) => group.models.length > 0);
  return {
    model,
    modelLabel: current ? customModelLabel(current) : model,
    provider: settings.aiProvider,
    groups: canSwitchModel(groups) ? groups : [],
    choose: (provider, model) =>
      setSettings({
        aiProvider: provider as typeof settings.aiProvider,
        agentModels: { ...chosen, [provider]: model },
      }),
  };
}
