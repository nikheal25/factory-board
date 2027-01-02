import { Board, BoardApplyInput, BoardApplyResult } from "@t3tools/contracts/board";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";

import { authLocationFlags } from "./config.ts";
import { resolveHostCliHint } from "./invocation.ts";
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
const cliFlags = { ...authLocationFlags, json: true, clientLabel: "t3 board cli" } as const;

const showCommand = Command.make("show", authLocationFlags).pipe(
  Command.withDescription(
    "Print the Board as JSON: its Sub-canvases, Boxes, other steps (Triggers too), Lines, deliveries and runs.",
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

const locationsCommand = Command.make("locations", authLocationFlags).pipe(
  Command.withDescription(
    "Print the projects as JSON. The `location` of a Box, a Trigger or a Sub-canvas is the id of one of them.",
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
  ...authLocationFlags,
  operations: Argument.String("operations").pipe(
    Argument.withDescription(
      'A JSON list of Board operations, for example [{"type":"subCanvas.run","id":"ci","runId":"<a new id>"}], or [{"type":"trigger.fire","id":"on-commit","runId":"<a new id>"}] to start what a Trigger starts. The factory-board skill of the Factory Board repository (.agents/skills/factory-board/SKILL.md) lists them.',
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
          const result = yield* tools.call("t3_board_apply", { operations }, BoardApplyResult);
          if (!result.applied.includes(true)) {
            const show = yield* resolveHostCliHint(
              "board show",
              flags.baseDir,
              Option.match(flags.devUrl, {
                onNone: () => [],
                onSome: ({ href }) => ["--dev-url", href],
              }),
            );
            // Not a failure: a workflow file that fires a paused Trigger must not fail with it.
            yield* Console.error(`No operation changed the Board. Read it with \`${show}\`.`);
          }
          yield* printJson(result);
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
