import { expect, test } from "bun:test";

import { AppError } from "@avoid.quest/error";
import {
  Blocked,
  NetworkError,
  NotFound,
  RateLimited,
} from "@avoid.quest/sources";

import { toPlatformError } from "./platform-source-error";

test("a listener reads what is true of their link, and the report keeps the cause", () => {
  const said = (cause: unknown) => {
    const error = toPlatformError("radiogarden", cause);
    expect(error.cause).toBe(cause);
    return [error.safeMessage, error.status, error.expected];
  };
  const noAnswer = "Radio Garden doesn't answer right now. Try again in a bit.";
  // Somebody mistyped the link: trying again doesn't help, and it is no fault to report.
  expect(said(new NotFound({ message: "404 from radio.garden" }))).toEqual([
    "There's nothing at that link.",
    404,
    true,
  ]);
  // The platform has enough of Radio's server, not of a listener who pasted one link.
  expect(said(new RateLimited({ message: "429" }))).toEqual([
    noAnswer,
    429,
    false,
  ]);
  expect(said(new NetworkError({ message: "reset" }))).toEqual([
    noAnswer,
    502,
    false,
  ]);
  expect(said(new Error("no stream"))).toEqual([noAnswer, 500, false]);
});

test("a platform that can't be reached is told apart from one that answers", () => {
  const category = (cause: unknown) =>
    toPlatformError("soundcloud", cause).category;
  expect(category(new NetworkError({ message: "reset" }))).toBe("network");
  expect(category(new RateLimited({ message: "429" }))).toBe("dependency");
});

test("what is refused for safety stays marked as that, and a worded error is left alone", () => {
  expect(
    toPlatformError(
      "bandcamp",
      new Blocked({ message: "private", reason: "ssrf" })
    )
  ).toMatchObject({ category: "security", status: 403 });
  const worded = new AppError({
    category: "validation",
    code: "X",
    safeMessage: "Only shows.",
  });
  expect(toPlatformError("mixcloud", worded)).toBe(worded);
});
