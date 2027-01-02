---
paths:
  - "apps/web/src/components/board/**/*.tsx"
---

# Board controls match T3 Code

Made wrong on ticket 07: warnings were orange paragraphs, two dialogs of the same feature had different titles, a Sub-canvas showed no id, and the owner said the buttons were "not up to T3 standards".

- Every control comes from `apps/web/src/components/ui`. Read the primitive before using it, and read `docs/internals/10_web-ui.md`.
- Pick a `variant` and a `size`. Never restyle a primitive through `className`. Layout classes go on the parent.
- A warning, an error or a notice is T3 Code's `Alert` with its `variant`, an icon, `AlertTitle` and `AlertDescription`. Never a coloured paragraph.
- An icon-only button has an `aria-label` and a tooltip, like its upstream neighbour. Every control is reachable by keyboard and shows focus.
- Dialogs of one feature are built the same way: the same title shape (icon and words), the same footer, the same order of fields.
- **Ids are on screen.** Anything the owner may need to name to an agent shows its id, with a label, and a press copies it. A Sub-canvas shows its id in its header.
- Before writing a new piece of UI, find the upstream T3 Code component that does the nearest thing and copy how it is built: spacing, sizes, copy tone, empty and disabled states.
- Text that is cut must have a tooltip with all of it, and nothing may be cut to nothing or pushed outside its frame at the smallest size the client allows.
- Text a person wrote holds long words such as `${trigger.body.pull_request.html_url}`. Where it may take more than one line it wraps (`break-words`). Try it with such a word.
- Controls that show over a row cover all of it. A status cut through by a button's background looks broken.
- A tooltip opens away from the controls of its own step (`side`). T3 Code's tooltip takes the pointer, so one that opens over Edit and Remove makes them impossible to press. Try it: rest on the text, then go to the control.
- A warning in a dialog is worked out from what the dialog holds now, not from what it opened with.
- After a visible change, look at it in a real client at the smallest and a normal size, and fix what looks off before saying it is done.
