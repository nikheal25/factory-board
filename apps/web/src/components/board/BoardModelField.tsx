import { useAtomValue } from "@effect/atom-react";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { createModelSelection } from "@t3tools/shared/model";
import { useGT } from "gt-react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useManagedPolicy } from "../../state/managedPolicy";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import type { Project } from "../../types";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";

/**
 * The model a Box or a Check will use: the one chosen, while its provider is still enabled, or
 * else the default of the location, as T3 Code's composer starts on it. Null with no provider.
 */
export function useBoardModel(
  environmentId: EnvironmentId,
  project: Project | null,
  chosen: ModelSelection | null,
): ModelSelection | null {
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const managedPolicy = useManagedPolicy(environmentId);
  const instanceEntries = providerInstanceEntriesFor(providers, settings, project?.id ?? null);
  return chosen !== null &&
    instanceEntries.some((entry) => entry.instanceId === chosen.instanceId && entry.enabled)
    ? chosen
    : scheduledTaskDefaultModel({ settings, providers, managedPolicy }, project);
}

/**
 * R4: chooses a model with T3 Code's own model picker and its options picker
 * (apps/web/src/components/chat/ProviderModelPicker.tsx and TraitsPicker.tsx), so the Board
 * offers exactly the models T3 Code does. `selection` is what `useBoardModel` returned.
 */
export function BoardModelField(props: {
  readonly environmentId: EnvironmentId;
  readonly project: Project | null;
  readonly selection: ModelSelection | null;
  readonly onChange: (model: ModelSelection) => void;
}) {
  const { environmentId, project, selection } = props;
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const instanceEntries = providerInstanceEntriesFor(providers, settings, project?.id ?? null);
  const activeEntry = instanceEntries.find((entry) => entry.instanceId === selection?.instanceId);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection?.instanceId,
    selection?.model,
    { keepHiddenSelection: true },
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <ProviderModelPicker
        // With no provider there is nothing to pick; the picker then shows its own empty state.
        activeInstanceId={
          selection?.instanceId ?? instanceEntries[0]?.instanceId ?? ("" as ProviderInstanceId)
        }
        environmentId={environmentId}
        instanceEntries={instanceEntries}
        isComposerOwned={false}
        lockedProvider={null}
        model={selection?.model ?? ""}
        modelOptionsByInstance={modelOptionsByInstance}
        settingLabel={gt`Model`}
        triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
        workspaceCwd={project?.workspaceRoot ?? null}
        onInstanceModelChange={(instanceId, model) =>
          props.onChange(createModelSelection(instanceId, model))
        }
      />
      {selection && activeEntry ? (
        <TraitsPicker
          allowPromptInjectedEffort={false}
          includePlanAgent={selectsPlanAgent(selection.options)}
          model={selection.model}
          modelOptions={selection.options ?? []}
          models={activeEntry.models}
          provider={activeEntry.driverKind}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          onModelOptionsChange={(options) =>
            props.onChange(createModelSelection(selection.instanceId, selection.model, options))
          }
        />
      ) : null}
    </div>
  );
}
