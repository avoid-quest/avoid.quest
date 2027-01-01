import { execFileSync } from "node:child_process";
import path from "node:path";

import type { Plugin } from "vite";

import type { ChangelogEntry } from "./src/lib/changelog.ts";

const VIRTUAL_ID = "virtual:changelog";
const NEWEST_DATE_GLOBAL = "__CHANGELOG_NEWEST_DATE__";
const RESOLVED_VIRTUAL_ID = `\0${VIRTUAL_ID}`;
const FIELD_SEPARATOR = "\u001F";
const RECORD_SEPARATOR = "\u001E";
const GIT_LOG_FORMAT = "%H%x1f%cI%x1f%s%x1f%b%x1e";
const SCAN_COUNT = 400;
const DEEPEN_COUNT = 500;

const CONVENTIONAL_SUBJECT = /^(?<type>\w+)(?:\([^)]*\))?!?:\s*(?<text>.+)$/u;
const PULL_REQUEST_SUFFIX = /\s*\(#\d+\)$/u;
const CHANGELOG_LINE = /^changelog:[ \t]*(?<text>.*)$/imu;
const CHANGELOG_LINES = /^changelog:[ \t]*(?<text>.*)$/gimu;
const CHANGELOG_SINCE =
  /^changelog-since:[ \t]*(?<hash>[0-9a-f]{4,40})[ \t]*$/imu;
const REVERTED_COMMIT = /This reverts commit (?<hash>[0-9a-f]{40})/gu;
const SQUASHED_COMMITS = /^\* /mu;
const HIDDEN_VALUES = new Set(["-", "no", "none", "skip"]);

type GitChangelogOptions = {
  types?: string[];
  limit?: number;
};

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

type Commit = { body: string; date: string; hash: string; subject: string };

function findRevertedCommits(commits: Commit[]) {
  const reverted = new Set<string>();
  for (const { body, hash } of commits) {
    if (reverted.has(hash)) {
      continue;
    }
    for (const match of body.matchAll(REVERTED_COMMIT)) {
      const target = match.groups?.hash;
      if (target) {
        reverted.add(target);
      }
    }
  }
  return reverted;
}

function readOwnBody({ body, subject }: Commit) {
  return (
    (PULL_REQUEST_SUFFIX.test(subject)
      ? body.split(SQUASHED_COMMITS, 1)[0]
      : body) ?? ""
  );
}

function readChangelogLines(commit: Commit) {
  return Array.from(
    readOwnBody(commit).matchAll(CHANGELOG_LINES),
    (match) => match.groups?.text?.trim() ?? ""
  ).filter(Boolean);
}

function squashesListedType({ body }: Commit, types: string[]) {
  const listStart = body.search(SQUASHED_COMMITS);
  if (listStart === -1) {
    return false;
  }
  return body
    .slice(listStart)
    .split(SQUASHED_COMMITS)
    .some((squashed) => {
      const type = CONVENTIONAL_SUBJECT.exec(squashed.split("\n", 1)[0] ?? "");
      const line = CHANGELOG_LINE.exec(squashed)
        ?.groups?.text?.trim()
        .toLowerCase();
      return (
        types.includes(type?.groups?.type ?? "") &&
        !(line && HIDDEN_VALUES.has(line))
      );
    });
}

function readSubjectText(commit: Commit, types: string[]) {
  const conventional = CONVENTIONAL_SUBJECT.exec(commit.subject);
  if (conventional) {
    return types.includes(conventional.groups?.type ?? "")
      ? conventional.groups?.text?.replace(PULL_REQUEST_SUFFIX, "")
      : undefined;
  }
  return PULL_REQUEST_SUFFIX.test(commit.subject) &&
    squashesListedType(commit, types)
    ? commit.subject.replace(PULL_REQUEST_SUFFIX, "")
    : undefined;
}

function readEntryTexts(commit: Commit, types: string[]) {
  const lines = readChangelogLines(commit);
  if (lines.some((line) => HIDDEN_VALUES.has(line.toLowerCase()))) {
    return [];
  }
  if (lines.length > 0) {
    return lines;
  }
  const subjectText = readSubjectText(commit, types);
  return subjectText ? [subjectText] : [];
}

function git(cwd: string, args: string[]) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf-8",
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  });
}

function findCoveredCommits(
  root: string,
  commits: Commit[],
  reverted: Set<string>,
  types: string[]
) {
  const covered = new Set<string>();
  for (const commit of commits) {
    if (
      reverted.has(commit.hash) ||
      covered.has(commit.hash) ||
      readEntryTexts(commit, types).length === 0
    ) {
      continue;
    }
    const since = CHANGELOG_SINCE.exec(
      readOwnBody(commit)
    )?.groups?.hash?.toLowerCase();
    if (!since) {
      continue;
    }
    try {
      const boundary = git(root, [
        "rev-parse",
        "--verify",
        `${since}^{commit}`,
      ]).trim();
      git(root, ["merge-base", "--is-ancestor", boundary, commit.hash]);
      for (const hash of git(root, [
        "rev-list",
        `${boundary}..${commit.hash}`,
      ]).split("\n")) {
        if (hash && hash !== commit.hash) {
          covered.add(hash);
        }
      }
    } catch {}
  }
  return covered;
}

function parseGitChangelog(
  root: string,
  log: string,
  { types = ["feat"], limit = 12 }: GitChangelogOptions = {}
): ChangelogEntry[] {
  const commits: Commit[] = log
    .split(RECORD_SEPARATOR)
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [hash = "", date = "", subject = "", body = ""] =
        record.split(FIELD_SEPARATOR);
      return { body, date, hash, subject };
    });
  const reverted = findRevertedCommits(commits);
  const covered = findCoveredCommits(root, commits, reverted, types);
  const entries: ChangelogEntry[] = [];
  const texts = new Set<string>();

  for (const commit of commits) {
    if (reverted.has(commit.hash) || covered.has(commit.hash)) {
      continue;
    }
    for (const [index, text] of readEntryTexts(commit, types).entries()) {
      if (entries.length >= limit) {
        return entries;
      }
      if (texts.has(text.toLowerCase())) {
        continue;
      }
      texts.add(text.toLowerCase());
      entries.push({
        date: commit.date,
        id: index === 0 ? commit.hash : `${commit.hash}:${index}`,
        text: capitalize(text),
      });
    }
  }
  return entries;
}

type GitChangelogSource = GitChangelogOptions & {
  paths?: string[];
};

export function readGitChangelog(
  root: string,
  { paths = ["."], ...options }: GitChangelogSource = {}
): ChangelogEntry[] {
  let isShallow = false;
  try {
    isShallow =
      git(root, ["rev-parse", "--is-shallow-repository"]).trim() === "true";
  } catch {}
  if (isShallow) {
    try {
      git(root, ["fetch", "--quiet", `--deepen=${DEEPEN_COUNT}`]);
    } catch {
      // oxlint-disable-next-line no-console -- the log of a build is where this is looked for
      console.warn("[changelog] Shallow clone; older changes are missing");
    }
  }
  try {
    const log = git(root, [
      "log",
      `--max-count=${SCAN_COUNT}`,
      `--format=${GIT_LOG_FORMAT}`,
      "HEAD",
      "--",
      ...paths,
    ]);
    return parseGitChangelog(root, log, options);
  } catch {
    // oxlint-disable-next-line no-console -- the log of a build is where this is looked for
    console.warn("[changelog] No git history; the changelog is empty");
    return [];
  }
}

export function gitChangelogPlugin(source: GitChangelogSource = {}): Plugin {
  let entries: ChangelogEntry[] = [];

  return {
    config(config) {
      entries = readGitChangelog(
        path.resolve(config.root ?? process.cwd()),
        source
      );
      return {
        define: {
          [NEWEST_DATE_GLOBAL]: JSON.stringify(entries[0]?.date ?? null),
        },
      };
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_ID) {
        return;
      }
      return `export default ${JSON.stringify(entries)};`;
    },
    name: "git-changelog",
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_VIRTUAL_ID : undefined;
    },
  };
}
