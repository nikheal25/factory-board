import { BoardStorageError } from "@t3tools/contracts/board";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { isBoardRunGroupId } from "@t3tools/shared/board";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import type { BoardTriggerEvent } from "./BoardFlow.logic.ts";

/** R41: a run has an event that cannot be read. The Box that names a value of it shows the message. */
export class BoardTriggerEventReadError extends Schema.TaggedError<BoardTriggerEventReadError>()(
  "BoardTriggerEventReadError",
  { group: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return "The event that started this run could not be read.";
  }
}

/**
 * R41: the event of each run a Trigger started, for the `${trigger.…}` of its Boxes. Events are
 * files beside `board.json` and not part of the Board, because the Board is sent to every client
 * and an event can be as large as a webhook request. The body is in the file as it was sent.
 */
export class BoardTriggerEvents extends Context.Service<
  BoardTriggerEvents,
  {
    /** Keeps the event for each run it started. `groups` are the ids of their thread groups. */
    readonly save: (
      groups: ReadonlyArray<string>,
      event: BoardTriggerEvent,
    ) => Effect.Effect<void, BoardStorageError>;
    /** The event of the run with this thread group, or null when it has none. */
    readonly read: (
      group: string,
    ) => Effect.Effect<BoardTriggerEvent | null, BoardTriggerEventReadError>;
    /** Drops the event of every run that is not one of `groups`. */
    readonly keepOnly: (groups: ReadonlySet<string>) => Effect.Effect<void>;
  }
>()("t3/board/BoardTriggerEvents") {}

/** The folder of the events, in the server's state directory. */
export const EVENTS_DIR = "board-trigger-events";
const EVENT_FILE_SUFFIX = ".json";
/** The name of the file with the event of the run with this thread group, in `EVENTS_DIR`. */
export const eventFileName = (group: string) => `${group}${EVENT_FILE_SUFFIX}`;

const StoredEvent = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.String,
    path: Schema.String,
    query: Schema.String,
    headers: Schema.Record(Schema.String, Schema.String),
    bodyText: Schema.String,
  }),
);
const decodeEvent = Schema.decodeUnknownEffect(StoredEvent);
const encodeEvent = Schema.encodeEffect(StoredEvent);

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const directory = path.join(stateDir, EVENTS_DIR);
  const fileOf = (group: string) => path.join(directory, eventFileName(group));

  const save: BoardTriggerEvents["Service"]["save"] = Effect.fn("BoardTriggerEvents.save")(
    function* (groups, event) {
      const contents = yield* encodeEvent(event);
      yield* fs.makeDirectory(directory, { recursive: true });
      yield* Effect.forEach(
        groups.filter(isBoardRunGroupId),
        (group) =>
          writeFileStringAtomically({ filePath: fileOf(group), contents }).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
          ),
        { discard: true },
      );
    },
    (effect, groups) =>
      effect.pipe(
        // The error says the Board was not written, so the log says which file it was.
        Effect.tapError((cause) =>
          Effect.logError("The Board could not keep the event of a run", {
            directory,
            groups,
            cause,
          }),
        ),
        Effect.mapError((cause) => new BoardStorageError({ operation: "write", cause })),
      ),
  );

  const read: BoardTriggerEvents["Service"]["read"] = Effect.fn("BoardTriggerEvents.read")(
    function* (group) {
      if (!isBoardRunGroupId(group)) return null;
      const contents = yield* fs.readFileString(fileOf(group)).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeed(null),
        ),
      );
      return contents === null ? null : yield* decodeEvent(contents);
    },
    (effect, group) =>
      effect.pipe(
        Effect.tapError((cause) =>
          Effect.logError("The Board could not read the event of a run", {
            directory,
            group,
            cause,
          }),
        ),
        Effect.mapError((cause) => new BoardTriggerEventReadError({ group, cause })),
      ),
  );

  const keepOnly: BoardTriggerEvents["Service"]["keepOnly"] = Effect.fn(
    "BoardTriggerEvents.keepOnly",
  )(
    function* (groups) {
      const files = yield* fs.readDirectory(directory).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeed<ReadonlyArray<string>>([]),
        ),
      );
      const dropped = files.filter((file) => {
        const group = path.basename(file, EVENT_FILE_SUFFIX);
        return file.endsWith(EVENT_FILE_SUFFIX) && isBoardRunGroupId(group) && !groups.has(group);
      });
      yield* Effect.forEach(
        dropped,
        (file) => fs.remove(path.join(directory, file)).pipe(Effect.ignore({ log: true })),
        { discard: true },
      );
    },
    // A file that stays does no harm: no Box is of its run any more.
    (effect) => effect.pipe(Effect.ignore({ log: true })),
  );

  return BoardTriggerEvents.of({ save, read, keepOnly });
});

/** The events kept in the server's state directory. Needs `ServerConfig`. */
export const layer = Layer.effect(BoardTriggerEvents, make);
