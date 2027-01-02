import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { BOARD_THREAD_GROUP, boardRunGroup } from "@t3tools/shared/board";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { WEBHOOK_MAX_BODY_BYTES } from "../scheduledTasks/webhookRoute.ts";
import type { BoardTriggerEvent } from "./BoardFlow.logic.ts";
import * as BoardTriggerEvents from "./BoardTriggerEvents.ts";

const layerState = ServerConfig.layerTest(process.cwd(), {
  prefix: "t3-board-trigger-events-test-",
}).pipe(Layer.provideMerge(NodeServices.layer));
const layerEvents = BoardTriggerEvents.layer.pipe(Layer.provideMerge(layerState));

const groupOf = (runId: string) =>
  boardRunGroup({ runId, subCanvasName: "CI/CD", at: undefined }).id;
const a = groupOf("a");
const b = groupOf("b");
const c = groupOf("c");

const eventOf = (bodyText: string): BoardTriggerEvent => ({
  method: "POST",
  path: "/api/hooks/board-trigger%3Anew-pr",
  query: "ref=main",
  headers: { "content-type": "application/json", "x-github-event": "pull_request" },
  bodyText,
});
const opened = eventOf('{"action":"opened"}');
const closed = eventOf('{"action":"closed"}');

/** Ids that `boardRunGroup` never makes. */
const NOT_A_RUN = [
  "",
  BOARD_THREAD_GROUP.id,
  "a/b",
  "../x",
  "../../x",
  `${a}/../../x`,
  BoardTriggerEvents.eventFileName(a),
  `${a} `,
  `${a}\n`,
  ` ${a}`,
];

const folder = Effect.gen(function* () {
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  return path.join(stateDir, BoardTriggerEvents.EVENTS_DIR);
});
const fileOf = (group: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    return path.join(yield* folder, BoardTriggerEvents.eventFileName(group));
  });
/** Puts a file where the event of `group` would be. */
const put = Effect.fn(function* (group: string, contents: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = yield* fileOf(group);
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFileString(file, contents);
});
/** Everything in the T3 home of the test. */
const home = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  return (yield* fs.readDirectory(baseDir, { recursive: true })).toSorted();
});

describe("BoardTriggerEvents", () => {
  it.effect("R41: the event of a run is there for each of its runs, and for no other run", () =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;

      yield* events.save([a, b], opened);

      assert.deepStrictEqual(yield* events.read(a), opened);
      assert.deepStrictEqual(yield* events.read(b), opened);
      assert.isNull(yield* events.read(c));
    }).pipe(Effect.provide(layerEvents)),
  );

  it.effect("R41: a Box that starts after a restart of the server still has the event", () =>
    Effect.gen(function* () {
      const life = <A, E>(
        body: (events: BoardTriggerEvents.BoardTriggerEvents["Service"]) => Effect.Effect<A, E>,
      ) =>
        Effect.flatMap(BoardTriggerEvents.BoardTriggerEvents, body).pipe(
          Effect.provide(BoardTriggerEvents.layer),
        );

      yield* life((events) => events.save([a], opened));

      assert.deepStrictEqual(yield* life((events) => events.read(a)), opened);
    }).pipe(Effect.provide(layerState)),
  );

  it.effect("R41: an event saved again for a run replaces the one it had", () =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      yield* events.save([a, b], opened);

      yield* events.save([a], closed);

      assert.deepStrictEqual(yield* events.read(a), closed);
      assert.deepStrictEqual(yield* events.read(b), opened);
    }).pipe(Effect.provide(layerEvents)),
  );

  it.effect("R41: a body as large as T3 Code takes comes back as it was", () =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      const text = '\u00e9 \u{1f6a8} "quoted" `${output}` \\ \r\n\u2028';
      const large = eventOf(text.repeat(Math.ceil(WEBHOOK_MAX_BODY_BYTES / text.length)));

      yield* events.save([a], large);

      // Compared here, because a failed assertion would print both bodies.
      assert.isTrue((yield* events.read(a))?.bodyText === large.bodyText);
    }).pipe(Effect.provide(layerEvents)),
  );

  it.effect.each(NOT_A_RUN)("R41: nothing is written for an id that is no run's: %j", (group) =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      yield* events.save([a], opened);
      const before = yield* home;

      yield* events.save([group], closed);

      assert.deepStrictEqual(yield* home, before);
      assert.deepStrictEqual(yield* events.read(a), opened);
    }).pipe(Effect.provide(layerEvents)),
  );

  it.effect.each(NOT_A_RUN)(
    "R41: nothing is read for an id that is no run's, also when a file is there: %j",
    (group) =>
      Effect.gen(function* () {
        const events = yield* BoardTriggerEvents.BoardTriggerEvents;
        const fs = yield* FileSystem.FileSystem;
        yield* events.save([a], opened);
        yield* put(group, yield* fs.readFileString(yield* fileOf(a)));

        assert.isNull(yield* events.read(group));
      }).pipe(Effect.provide(layerEvents)),
  );

  it.effect("R41: an id that is no run's does not keep the event from the runs beside it", () =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;

      yield* events.save(["../x", a, "", b], opened);

      assert.deepStrictEqual(yield* events.read(a), opened);
      assert.deepStrictEqual(yield* events.read(b), opened);
    }).pipe(Effect.provide(layerEvents)),
  );

  it.effect.each([
    "",
    "not JSON",
    '{"method":"POST"',
    "null",
    "[]",
    "{}",
    '{"method":"POST","path":"","query":"","headers":{}}',
    '{"method":"POST","path":"","query":"","headers":{"x-count":1},"bodyText":""}',
    '{"method":"POST","path":"","query":"","headers":{},"bodyText":{"action":"opened"}}',
  ])("R41: a damaged event is an error, and the other runs keep theirs: %j", (contents) =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      yield* events.save([a, b], opened);

      yield* put(a, contents);

      const error = yield* Effect.flip(events.read(a));
      assert.instanceOf(error, BoardTriggerEvents.BoardTriggerEventReadError);
      assert.strictEqual(error.group, a);
      assert.deepStrictEqual(yield* events.read(b), opened);
    }).pipe(Effect.provide(layerEvents)),
  );

  it.effect(
    "R41: an event that is there and cannot be opened is an error, not a run with none",
    () =>
      Effect.gen(function* () {
        const events = yield* BoardTriggerEvents.BoardTriggerEvents;
        const fs = yield* FileSystem.FileSystem;
        yield* events.save([b], opened);
        yield* fs.makeDirectory(yield* fileOf(a));

        assert.instanceOf(
          yield* Effect.flip(events.read(a)),
          BoardTriggerEvents.BoardTriggerEventReadError,
        );
        assert.isNull(yield* events.read(c));
      }).pipe(Effect.provide(layerEvents)),
  );

  it.effect("R41: an event that cannot be written is an error, so its run is not started", () =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* fs.makeDirectory(path.dirname(yield* folder), { recursive: true });
      yield* fs.writeFileString(yield* folder, "a file is where the folder would be");

      const error = yield* Effect.flip(events.save([a], opened));

      assert.strictEqual(error._tag, "BoardStorageError");
      assert.strictEqual(error.operation, "write");
    }).pipe(Effect.provide(layerEvents)),
  );

  it.effect("R41: the events of the runs that are left are kept, and every other is dropped", () =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      const fs = yield* FileSystem.FileSystem;
      const startsAlike = groupOf("b2");
      yield* events.save([a, b, startsAlike], opened);

      yield* events.keepOnly(new Set([b, c]));

      assert.deepStrictEqual(yield* fs.readDirectory(yield* folder), [
        BoardTriggerEvents.eventFileName(b),
      ]);
      assert.deepStrictEqual(yield* events.read(b), opened);

      yield* events.keepOnly(new Set());

      assert.deepStrictEqual(yield* fs.readDirectory(yield* folder), []);
    }).pipe(Effect.provide(layerEvents)),
  );

  it.effect("R41: what is in the folder and is not an event stays", () =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const notEvents = [
        "notes.txt",
        BoardTriggerEvents.eventFileName("notes"),
        BoardTriggerEvents.eventFileName(BOARD_THREAD_GROUP.id),
        a,
        `${BoardTriggerEvents.eventFileName(a)}.bak`,
      ];
      yield* events.save([a], opened);
      for (const file of notEvents) {
        yield* fs.writeFileString(path.join(yield* folder, file), "mine");
      }

      yield* events.keepOnly(new Set());

      assert.sameMembers(yield* fs.readDirectory(yield* folder), notEvents);
    }).pipe(Effect.provide(layerEvents)),
  );

  it.effect("R41: one file that cannot be dropped does not keep the events after it", () =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* events.save([b, c], opened);
      // A folder is not removed the way a file is.
      yield* fs.makeDirectory(path.join(yield* fileOf(a), "held"), { recursive: true });

      yield* events.keepOnly(new Set([c]));

      assert.isNull(yield* events.read(b));
      assert.deepStrictEqual(yield* events.read(c), opened);
    }).pipe(Effect.provide(layerEvents)),
  );

  it.effect("R41: dropping events before there was ever one is no error and makes nothing", () =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      const before = yield* home;

      yield* events.keepOnly(new Set([a]));

      assert.deepStrictEqual(yield* home, before);
      assert.isNull(yield* events.read(a));
    }).pipe(Effect.provide(layerEvents)),
  );
});
