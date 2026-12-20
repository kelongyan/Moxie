import { useEffect } from "react";
import { useSettings } from "../../prefs/SettingsContext";
import { useProviderCatalog } from "../provider-catalog";
import { useConnectedProviders } from "../../settings/sections/provider-connection";

/**
 * Whether the chosen AI provider is connected, re-checked when the window
 * gains focus (after Settings was used). Null until the first check answers.
 */
export function useProviderConnected(): boolean | null {
  const { settings } = useSettings();
  const catalog = useProviderCatalog();
  const { isConnected, activeKnown, refreshConnected } = useConnectedProviders(
    catalog,
    settings.aiProvider,
  );
  useEffect(() => {
    const active = catalog.find((entry) => entry.id === settings.aiProvider);
    if (!active) return;
    const refresh = () => refreshConnected(active);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [catalog, settings.aiProvider, refreshConnected]);
  return activeKnown ? isConnected : null;
}
