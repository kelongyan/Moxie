import { useEffect, useState } from "react";
import { listenToThisWindow } from "../platform/events";
import { CUSTOM_ENDPOINT_CHANGED } from "../platform/ipc-auth";
import {
  auth,
  type CustomEndpointConfig,
  type CustomEndpointModel,
} from "../platform/ipc";
import { useSettingsIndexing } from "../settings/indexing";

/** A model in the Settings list, with whether it is enabled for the pickers. */
export type CustomModelChoice = CustomEndpointModel & { selected: boolean };

/** Matches CustomEndpointConfig::model_id in auth/custom_endpoint.rs. */
export function activeCustomModel(
  models: readonly CustomEndpointModel[],
  id: string,
) {
  return models.find((model) => model.id === id) ?? models[0];
}

export function customModelLabel(model: CustomEndpointModel): string {
  return model.alias || model.id;
}

/** Refreshing the catalog keeps the models the user enabled, even when an
 *  endpoint leaves some of its model IDs out of the response. */
export function mergeModelChoices(
  choices: readonly CustomModelChoice[],
  ids: readonly string[],
): CustomModelChoice[] {
  const available = new Set(ids.map((id) => id.trim()).filter(Boolean));
  const kept = choices.filter(
    (choice) => choice.selected || available.has(choice.id),
  );
  for (const { id } of kept) available.delete(id);
  return [
    ...kept,
    ...Array.from(available, (id) => ({
      id,
      alias: null,
      selected: false,
    })),
  ];
}

/** The saved list is the canonical one: it has trimmed aliases and has no
 *  duplicates. Keep fetched models that were not saved, so the catalog can
 *  still be edited without fetching again. */
export function reconcileSavedModels(
  choices: readonly CustomModelChoice[],
  models: readonly CustomEndpointModel[],
): CustomModelChoice[] {
  const saved = new Map(models.map((model) => [model.id, model]));
  const next = choices
    .filter((choice) => !choice.selected || saved.has(choice.id))
    .map((choice) => {
      const model = saved.get(choice.id);
      return model
        ? { ...choice, id: model.id, alias: model.alias, selected: true }
        : { ...choice, selected: false };
    });
  for (const model of models) {
    if (!next.some((choice) => choice.id === model.id)) {
      next.push({ ...model, selected: true });
    }
  }
  return next;
}

/** The saved endpoint, refreshed when any app window saves it. */
export function useCustomEndpoint(
  enabled: boolean,
): CustomEndpointConfig | null {
  const [endpoint, setEndpoint] = useState<CustomEndpointConfig | null>(null);
  const indexing = useSettingsIndexing();
  useEffect(() => {
    if (!enabled || indexing) return;
    let live = true;
    let readId = 0;
    const refresh = () => {
      if (!live) return;
      const id = ++readId;
      void auth.customEndpointStatus().then(
        (value) => {
          if (live && id === readId) setEndpoint(value);
        },
        () => {
          if (live && id === readId) setEndpoint(null);
        },
      );
    };
    const subscription = listenToThisWindow<void>(
      CUSTOM_ENDPOINT_CHANGED,
      refresh,
    );
    // Subscribe first so a save during mount can't leave the list stale.
    void subscription.then(refresh, refresh);
    return () => {
      live = false;
      void subscription.then(
        (unlisten) => unlisten(),
        () => {},
      );
    };
  }, [enabled, indexing]);
  return enabled ? endpoint : null;
}
