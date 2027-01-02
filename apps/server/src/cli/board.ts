import { Board, BoardApplyInput, BoardApplyResult } from "@t3tools/contracts/board";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";

import { projectLocationFlags } from "./config.ts";
import {
  listAllProjects,
  printJson,
  reportThreadErrors,
  ThreadUsageError,
  withThreadTools,
} from "./thread.ts";

// Owner's words, section 12: other agents edit the Board. An agent in a thread, or a script on
// this machine, reaches the Board tools through these commands, as it reaches threads and workflows.

const BoardResult = Schema.Struct({ board: Board });
const decodeOperations = Schema.decodeUnknownEffect(
  Schema.fromJsonString(BoardApplyInput.fields.operations),
);
const cliFlags = { ...projectLocationFlags, json: true, clientLabel: "t3 board cli" } as const;

const showCommand = Command.make("show", projectLocationFlags).pipe(
  Command.withDescription(
    "Print the Board as JSON: its Sub-canvases, Boxes, other steps (Hooks too), Lines and deliveries.",
  ),
  Command.withHandler((flags) =>
    withThreadTools(
      { ...cliFlags, ...flags },
      Effect.fn("cli.board.show")(function* (tools) {
        yield* printJson((yield* tools.call("t3_board_read", {}, BoardResult)).board);
      }),
    ).pipe(reportThreadErrors),
  ),
);

const locationsCommand = Command.make("locations", projectLocationFlags).pipe(
  Command.withDescription(
    "Print the projects as JSON. A Box's `location` is the id of one of them (R4).",
  ),
  Command.withHandler((flags) =>
    withThreadTools(
      { ...cliFlags, ...flags },
      Effect.fn("cli.board.locations")(function* (tools) {
        const projects = yield* listAllProjects(tools);
        yield* printJson(
          projects.map(({ id, title, workspaceRoot }) => ({ id, title, workspaceRoot })),
        );
      }),
    ).pipe(reportThreadErrors),
  ),
);

const applyCommand = Command.make("apply", {
  ...projectLocationFlags,
  operations: Argument.String("operations").pipe(
    Argument.withDescription(
      'A JSON list of Board operations, such as [{"type":"subCanvas.run","id":"ci","runId":"run-1"}], or [{"type":"hook.fire","id":"new-pr","runId":"run-2"}] to start what a Hook starts. .agents/skills/factory-board/SKILL.md lists them.',
    ),
  ),
}).pipe(
  Command.withDescription(
    "Change the Board with a JSON list of operations, and print which of them changed it.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const operations = yield* decodeOperations(flags.operations).pipe(
        Effect.mapError(
          (cause) =>
            new ThreadUsageError({
              detail: `The operations are not a JSON list of Board operations. ${cause.message}`,
              cause,
            }),
        ),
      );
      yield* withThreadTools(
        { ...cliFlags, ...flags },
        Effect.fn("cli.board.apply")(function* (tools) {
          yield* printJson(yield* tools.call("t3_board_apply", { operations }, BoardApplyResult));
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

/** `t3 board`: read and change the Board of the running server. */
export const boardCommand = Command.make("board").pipe(
  Command.withDescription("Read and change the Factory Board on the running server."),
  Command.withSubcommands([showCommand, locationsCommand, applyCommand]),
);
