import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import { asFetch } from "@/lib/metadata/test-network";

import { handleFeedbackRequest } from "./endpoint";

const VALID_SESSION_ID =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

type Issue = { body: string; labels: string[]; title: string };

/** What GitHub was asked for, and the issues that it got. */
const asked: { authorization: string | null; url: string }[] = [];
const issues: Issue[] = [];
let isGitHubDown = false;
let github: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;

beforeEach(() => {
  asked.length = 0;
  issues.length = 0;
  isGitHubDown = false;
  const answer = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const { headers, method, url } = request;
    asked.push({
      authorization: headers.get("authorization"),
      url: `${method} ${url}`,
    });
    if (isGitHubDown) {
      return Response.json({ message: "down" }, { status: 422 });
    }
    issues.push(await request.json());
    return Response.json(
      { html_url: "https://github.test/issue/1", id: 1, number: 1, title: "x" },
      { status: 201 }
    );
  };
  github = spyOn(globalThis, "fetch").mockImplementation(asFetch(answer));
});
afterEach(() => github.mockRestore());

const limit = mock((_options: { key: string }) =>
  Promise.resolve({ success: true })
);
beforeEach(() => {
  limit.mockClear();
});

/** Sends the form as the page does. */
function send(fields: Record<string, string> = {}, cookie?: string) {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    body: "The deck meter stopped moving.",
    ...fields,
  })) {
    form.set(name, value);
  }
  return handleFeedbackRequest(
    new Request("https://radio.test/api/feedback", {
      body: form,
      headers: {
        "cf-connecting-ip": "203.0.113.10",
        ...(cookie ? { cookie } : {}),
      },
      method: "POST",
    }),
    { GIT_FEEDBACK_GITHUB_TOKEN: "token", "proxy-rate-limit": { limit } }
  );
}

/** What the issue says of the mode. */
const modeRow = async (mode?: string) => {
  issues.length = 0;
  await send(
    mode === undefined ? {} : { untrustedMetadata: JSON.stringify({ mode }) }
  );
  return issues[0]?.body
    .split("\n")
    .find((line) => line.startsWith("| Mode |"));
};

describe("handleFeedbackRequest", () => {
  test("returns capabilities for GET requests without rate limiting", async () => {
    const response = await handleFeedbackRequest(
      new Request("https://radio.test/api/feedback", { method: "GET" }),
      { GIT_FEEDBACK_GITHUB_TOKEN: "token", "proxy-rate-limit": { limit } }
    );

    expect(response.status).toBe(200);
    expect(limit).not.toHaveBeenCalled();
    expect(await response.json()).toEqual({
      categories: ["bug", "idea", "question"],
    });
    expect(asked).toEqual([]);
  });

  test("rate limits feedback by Cloudflare IP", async () => {
    const response = await send(
      { category: "bug" },
      `radio_session_id=${VALID_SESSION_ID}`
    );

    expect(response.status).toBe(201);
    expect(limit).toHaveBeenCalledWith({
      key: "feedback:ip:203.0.113.10",
    });
    expect(asked).toEqual([
      {
        authorization: "token token",
        url: "POST https://api.github.com/repos/avoid-quest/avoid.quest/issues",
      },
    ]);
    expect(issues[0]?.title).toStartWith("[GF]");
    expect(issues[0]?.body).toContain("The deck meter stopped moving.");
    expect(issues[0]?.labels).toEqual(["git-feedback", "radio", "bug"]);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  test("creates session and sets cookie for anonymous feedback", async () => {
    const response = await send();

    expect(response.status).toBe(201);
    expect(limit).toHaveBeenCalledWith({
      key: "feedback:ip:203.0.113.10",
    });
    expect(response.headers.get("set-cookie")).toStartWith("radio_session_id=");
  });

  test("returns 429 when feedback rate limit is exceeded", async () => {
    limit.mockResolvedValueOnce({ success: false });
    const response = await send();

    expect(response.status).toBe(429);
    expect(asked).toEqual([]);
  });

  test("excludes legacy contact email while preserving non-sensitive context", async () => {
    await send({
      category: "bug",
      pageUrl: "https://radio.test/?email=listener@example.com#private",
      untrustedMetadata: JSON.stringify({
        contactEmail: "listener@example.com",
        mode: "dj",
      }),
      userAgent: "Test Browser",
    });

    const [issue] = issues;
    expect(issue?.body).not.toContain("## Contact");
    expect(JSON.stringify(issue)).not.toContain("listener@example.com");
    expect(issue?.body).toContain("- Page URL: https://radio.test/");
    expect(issue?.body).toContain("## Context");
    expect(issue?.body).toContain("| Category | Bug report |");
    expect(issue?.body).toContain("| Mode | DJ |");
    expect(issue?.body).toContain("<summary>Details</summary>");
    expect(issue?.body).toContain("- App version: v");

    // Nor does it end up in a log when GitHub refuses it.
    isGitHubDown = true;
    const logs = (["error", "info", "log", "warn"] as const).map((level) =>
      spyOn(console, level).mockImplementation(() => undefined)
    );
    try {
      const response = await send();
      expect(response.status).toBe(502);
      expect(
        JSON.stringify(logs.map(({ mock: { calls } }) => calls))
      ).not.toContain("deck meter");
    } finally {
      for (const log of logs) {
        log.mockRestore();
      }
    }
  });

  test("labels node and the retired multiple and treats garbage modes as Unknown", async () => {
    expect(await modeRow("node")).toBe("| Mode | Node |");
    expect(await modeRow("single")).toBe("| Mode | Single |");
    // Retired, but named so triage can spot an outdated client.
    expect(await modeRow("multiple")).toBe("| Mode | Multiple |");
    expect(await modeRow("<script>|x")).toBe("| Mode | Unknown |");
    expect(await modeRow("toString")).toBe("| Mode | Unknown |");
    expect(await modeRow()).toBe("| Mode | Not provided |");
  });
});
