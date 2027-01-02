import { BoardStorageError } from "@t3tools/contracts/board";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import type { BoardHookEvent } from "./BoardFlow.logic.ts";

/**
 * R41: the events Hooks emitted, each kept for the Boxes of the run it started. They are files
 * beside `board.json` and not part of the Board, because only the server fills `${hook.…}` in:
 * an event is the size of a webhook request, and the Board is sent to every client.
 */
export class BoardHookEvents extends Context.Service<
  BoardHookEvents,
  {
    /** Keeps the event under each run it started. `groups` are the ids of those runs' thread groups. */
    readonly save: (
      groups: ReadonlyArray<string>,
      event: BoardHookEvent,
    ) => Effect.Effect<void, BoardStorageError>;
    /** The event that started the run with this thread group, or null when no Hook's event did. */
    readonly read: (group: string) => Effect.Effect<BoardHookEvent | null>;
    /** Drops every event whose run is not one of `groups`: no step is of that run any more. */
    readonly keepOnly: (groups: ReadonlySet<string>) => Effect.Effect<void>;
  }
>()("t3/board/BoardHookEvents") {}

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

// The id of a run's thread group is made of these only (`boardRunGroup` in @t3tools/shared/board),
// so it is a file name as it is. Anything else is not the id of a run.
const GROUP_ID = /^[a-zA-Z0-9_-]+$/;
const EXTENSION = ".json";

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const directory = path.join(stateDir, "board-hook-events");
  const fileOf = (group: string) => path.join(directory, `${group}${EXTENSION}`);

  const save: BoardHookEvents["Service"]["save"] = Effect.fn("BoardHookEvents.save")(
    function* (groups, event) {
      const contents = yield* encodeEvent(event);
      yield* fs.makeDirectory(directory, { recursive: true });
      yield* Effect.forEach(
        groups.filter((group) => GROUP_ID.test(group)),
        (group) =>
          writeFileStringAtomically({ filePath: fileOf(group), contents }).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
          ),
        { discard: true },
      );
    },
    Effect.mapError((cause) => new BoardStorageError({ operation: "write", cause })),
  );

  // An event that cannot be read is no event: the Box starts, and `${hook.…}` leaves nothing.
  const read: BoardHookEvents["Service"]["read"] = Effect.fn("BoardHookEvents.read")(
    function* (group) {
      if (!GROUP_ID.test(group)) return null;
      return yield* fs
        .readFileString(fileOf(group))
        .pipe(Effect.flatMap(decodeEvent), Effect.option, Effect.map(Option.getOrNull));
    },
  );

  const keepOnly: BoardHookEvents["Service"]["keepOnly"] = Effect.fn("BoardHookEvents.keepOnly")(
    function* (groups) {
      const files = yield* fs.readDirectory(directory);
      yield* Effect.forEach(
        files.filter(
          (file) => file.endsWith(EXTENSION) && !groups.has(file.slice(0, -EXTENSION.length)),
        ),
        (file) => Effect.ignore(fs.remove(path.join(directory, file))),
        { discard: true },
      );
    },
    // A file that stays is only read by a run that no longer exists.
    (effect) => Effect.ignore(effect),
  );

  return BoardHookEvents.of({ save, read, keepOnly });
});

/** The events kept in the server's state directory. Needs `ServerConfig`. */
export const layer = Layer.effect(BoardHookEvents, make);
