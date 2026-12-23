import { useCallback, useEffect, useMemo, useState } from "react";
import type { Strings, TextKey } from "../../i18n/strings";
import type { ProviderCatalogEntry } from "../../ai/provider-catalog";
import { auth } from "../../platform/ipc";
import type { AiProvider } from "../../prefs/SettingsContext";
import { useCustomEndpoint } from "../../ai/custom-models";
import { useSettingsIndexing } from "../indexing";

/** Whether each AI provider is connected (by account, key or custom
 *  endpoint), and its name as Settings shows it. */

// The catalog's labels are brand names, the same in every language - except
// these: "custom" is a description, Doubao is known in Chinese by its
// Chinese name, and MiniMax's two platforms are told apart in words.
const LOCALIZED_LABELS: Partial<Record<string, TextKey>> = {
  custom: "providerCustom",
  doubao: "providerDoubao",
  minimax: "providerMiniMax",
  "minimax-intl": "providerMiniMaxIntl",
};

export function localizedLabel(
  entry: ProviderCatalogEntry,
  t: Strings,
): string {
  const key = LOCALIZED_LABELS[entry.id];
  return key ? t[key] : entry.label;
}

/// Normalizes each provider's differently shaped "is it connected" check to
/// one boolean per auth method.
export async function fetchConnected(
  entry: ProviderCatalogEntry,
): Promise<{ oauth: boolean; apiKey: boolean }> {
  // Checked apart, so a sign-in that can't be read doesn't hide a saved key.
  const [oauth, apiKey] = await Promise.all([
    entry.auth.includes("oauth")
      ? auth
          .oauthStatus(entry.id)
          .then((s) => s.configured)
          .catch(() => false)
      : false,
    entry.auth.includes("api_key")
      ? entry.keyOptional || auth.providerApiKeyStatus(entry.id)
      : false,
  ]);
  return { oauth, apiKey };
}

export interface ConnectedState {
  oauth: boolean;
  apiKey: boolean;
}

/** Each catalog provider's connection, checked as the catalog loads and
 *  after a sign-in changes; the selected one's is also reported. */
export function useConnectedProviders(
  catalog: ProviderCatalogEntry[],
  activeId: AiProvider,
  onActiveConnectedChange?: (connected: boolean) => void,
) {
  const indexing = useSettingsIndexing();
  const [connections, setConnected] = useState<
    Partial<Record<AiProvider, ConnectedState>>
  >({});
  const custom = catalog.find((entry) => entry.auth.includes("custom"));
  const customEndpoint = useCustomEndpoint(!!custom && !indexing);
  const connected = custom
    ? {
        ...connections,
        [custom.id]: {
          oauth: false,
          apiKey: (customEndpoint?.models.length ?? 0) > 0,
        },
      }
    : connections;

  const refreshConnected = useCallback((entry: ProviderCatalogEntry) => {
    fetchConnected(entry)
      .then((state) => setConnected((prev) => ({ ...prev, [entry.id]: state })))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (indexing) return;
    for (const entry of catalog) {
      if (!entry.auth.includes("custom")) refreshConnected(entry);
    }
  }, [catalog, refreshConnected, indexing]);

  const activeConnected = connected[activeId];
  const activeKnown = activeConnected !== undefined;
  const isConnected = !!(activeConnected?.oauth || activeConnected?.apiKey);
  useEffect(() => {
    if (indexing) return;
    onActiveConnectedChange?.(isConnected);
  }, [isConnected, onActiveConnectedChange, indexing]);

  return {
    connected,
    refreshConnected,
    isConnected,
    activeKnown,
    customEndpoint,
  };
}

/** The provider list's search: the query typed and the providers whose
 *  name (as shown) or id holds it. */
export function useProviderSearch(catalog: ProviderCatalogEntry[], t: Strings) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter(
      (e) => localizedLabel(e, t).toLowerCase().includes(q) || e.id.includes(q),
    );
  }, [catalog, query, t]);
  return { query, setQuery, filtered };
}
