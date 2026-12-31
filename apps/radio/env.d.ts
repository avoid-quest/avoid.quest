declare const __APP_VERSION__: string;
declare const __SENTRY_RELEASE__: string;
/** The newest What's new entry's date, or null; see `git-changelog.ts`. */
declare const __CHANGELOG_NEWEST_DATE__: string | null;

declare namespace Cloudflare {
  /** Secrets, which `wrangler types` doesn't know. */
  interface Env {
    readonly RADIO_SENTRY_DSN?: string;
    readonly SENTRY_DSN?: string;
  }
}

/** Chrome has it, Safari and Firefox don't. */
interface Navigator {
  readonly connection?: {
    readonly effectiveType?: string;
    readonly saveData?: boolean;
  };
}

declare module "virtual:changelog" {
  const entries: import("./src/lib/changelog").ChangelogEntry[];
  export default entries;
}
