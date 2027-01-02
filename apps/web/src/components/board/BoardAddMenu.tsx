import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import {
  BOARD_TRIGGER_TYPES,
  type BoardTriggerPreset,
  type BoardTriggerPresetGroup,
  type BoardTriggerTypeOffer,
  boardTriggerTypeTitle,
} from "@t3tools/client-runtime/board/triggers";
import type { BoardTriggerType } from "@t3tools/contracts/board";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  ClockIcon,
  DownloadIcon,
  ListChecksIcon,
  MessageSquareIcon,
  PlusIcon,
  ShieldQuestionIcon,
  SquarePenIcon,
} from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";

import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSearchInput,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { matchingPresetGroups } from "./boardAddMenu.logic";
import { BoardTriggerTypeIcon } from "./BoardTriggerTypeIcon";

// As T3 Code draws a menu row that explains itself (../pullRequest/PullRequestDetailActions.tsx).
const ROW_ICON_CLASS = "mt-1 size-3.5 shrink-0 self-start";

// R47: a custom Trigger is set up once it is on the Board, so there is nothing to choose first.
const OPENS_SUB_MENU: Record<BoardTriggerType, boolean> = {
  webhook: true,
  schedule: true,
  workflow: true,
  custom: false,
};

/** What a row of the Add menu holds. The icon is a child of the row itself, which sizes it. */
function AddMenuRow(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail: string;
}) {
  return (
    <>
      {props.icon}
      <span className="flex min-w-0 flex-col">
        <span>{props.title}</span>
        <span className="text-xs text-muted-foreground">{props.detail}</span>
      </span>
    </>
  );
}

function TriggerPresetItem(props: {
  readonly preset: BoardTriggerPreset;
  readonly onAddTrigger: (preset: BoardTriggerPreset) => void;
}) {
  const messages = useMessages();
  const { preset } = props;
  return (
    <MenuItem onClick={() => props.onAddTrigger(preset)}>
      <AddMenuRow
        detail={messages(preset.detail)}
        icon={<BoardTriggerTypeIcon className={ROW_ICON_CLASS} type={preset.type} />}
        title={messages(preset.title)}
      />
    </MenuItem>
  );
}

function TriggerPresetGroups(props: {
  readonly groups: ReadonlyArray<BoardTriggerPresetGroup>;
  readonly onAddTrigger: (preset: BoardTriggerPreset) => void;
}) {
  const messages = useMessages();
  return props.groups.map((group, index) => (
    <Fragment key={group.title ?? ""}>
      {index === 0 ? null : <MenuSeparator />}
      <MenuGroup>
        {group.title === null ? null : <MenuGroupLabel>{messages(group.title)}</MenuGroupLabel>}
        {group.presets.map((preset) => (
          <TriggerPresetItem key={preset.title} preset={preset} onAddTrigger={props.onAddTrigger} />
        ))}
      </MenuGroup>
    </Fragment>
  ));
}

// As T3 Code searches a long submenu (../pullRequest/PullRequestListFilters.tsx).
function SearchedTriggerPresets(props: {
  readonly groups: ReadonlyArray<BoardTriggerPresetGroup>;
  readonly onAddTrigger: (preset: BoardTriggerPreset) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [query, setQuery] = useState("");
  const groups = matchingPresetGroups(props.groups, query, (message) => messages(message));
  return (
    <>
      <MenuSearchInput
        autoFocus
        render={<MenuPrimitive.Input />}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        placeholder={gt`Search Triggers`}
        aria-label={gt`Search Triggers`}
      />
      <MenuPrimitive.List>
        {groups.length === 0 ? <MenuItem disabled>{gt`No Triggers found`}</MenuItem> : null}
        <TriggerPresetGroups groups={groups} onAddTrigger={props.onAddTrigger} />
      </MenuPrimitive.List>
    </>
  );
}

function TriggerTypeSubMenu(props: {
  readonly offer: BoardTriggerTypeOffer;
  readonly onAddTrigger: (preset: BoardTriggerPreset) => void;
}) {
  const messages = useMessages();
  const { offer } = props;
  const searched = offer.groups.length > 1;
  const Presets = searched ? SearchedTriggerPresets : TriggerPresetGroups;
  const subMenu = (
    <MenuSub>
      <MenuSubTrigger>
        <AddMenuRow
          detail={messages(offer.detail)}
          icon={<BoardTriggerTypeIcon className={ROW_ICON_CLASS} type={offer.type} />}
          title={messages(boardTriggerTypeTitle(offer.type))}
        />
      </MenuSubTrigger>
      <MenuSubPopup>
        <Presets groups={offer.groups} onAddTrigger={props.onAddTrigger} />
      </MenuSubPopup>
    </MenuSub>
  );
  return searched ? (
    <MenuPrimitive.FilterProvider filter={null}>{subMenu}</MenuPrimitive.FilterProvider>
  ) : (
    subMenu
  );
}

/**
 * The Board's Add button and its menu (R24): every step the owner can add, a chat he already has,
 * an exported Sub-canvas, and the Triggers. R46: each type of Trigger is an entry of its own.
 */
export function BoardAddMenu(props: {
  readonly onAddBox: () => void;
  readonly onAddStart: () => void;
  readonly onAddCheck: () => void;
  readonly onAddHumanApproval: () => void;
  readonly onAddChat: () => void;
  readonly onImport: () => void;
  readonly onAddTrigger: (preset: BoardTriggerPreset) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const addActions = [
    {
      title: msg("Box"),
      detail: msg("A new chat you set up and start here"),
      icon: SquarePenIcon,
      onClick: props.onAddBox,
    },
    {
      title: msg("Start"),
      detail: msg("Starts the steps after it by hand"),
      icon: ClockIcon,
      onClick: props.onAddStart,
    },
    {
      title: msg("Check"),
      detail: msg("An LLM call answers yes or no"),
      icon: ListChecksIcon,
      onClick: props.onAddCheck,
    },
    {
      title: msg("Human approval"),
      detail: msg("Waits until you approve"),
      icon: ShieldQuestionIcon,
      onClick: props.onAddHumanApproval,
    },
    {
      title: msg("Chat"),
      detail: msg("A chat you already have, as a Box"),
      icon: MessageSquareIcon,
      onClick: props.onAddChat,
    },
    {
      title: msg("Import sub-canvas"),
      detail: msg("Bring in an exported sub-canvas"),
      icon: DownloadIcon,
      onClick: props.onImport,
    },
  ] as const;
  return (
    <Menu>
      <SharedTooltipTrigger
        label={gt`Add to the Board`}
        render={
          <MenuTrigger
            render={
              <Button size="sm" variant="ghost">
                <PlusIcon />
                <T>Add</T>
              </Button>
            }
          />
        }
      />
      <MenuPopup align="start">
        {addActions.map((action) => {
          const Icon = action.icon;
          return (
            <MenuItem key={action.title} onClick={action.onClick}>
              <AddMenuRow
                detail={messages(action.detail)}
                icon={<Icon aria-hidden className={ROW_ICON_CLASS} />}
                title={messages(action.title)}
              />
            </MenuItem>
          );
        })}
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>
            <T>Triggers</T>
          </MenuGroupLabel>
          {BOARD_TRIGGER_TYPES.map((offer) =>
            OPENS_SUB_MENU[offer.type] ? (
              <TriggerTypeSubMenu
                key={offer.type}
                offer={offer}
                onAddTrigger={props.onAddTrigger}
              />
            ) : (
              offer.groups
                .flatMap((group) => group.presets)
                .map((preset) => (
                  <TriggerPresetItem
                    key={preset.title}
                    preset={preset}
                    onAddTrigger={props.onAddTrigger}
                  />
                ))
            ),
          )}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
