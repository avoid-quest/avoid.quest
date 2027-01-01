declare const __APP_VERSION__: string;
declare const __SENTRY_RELEASE__: string;
declare const __CHANGELOG_NEWEST_DATE__: string | null;

declare namespace Cloudflare {
  interface Env {
    readonly RADIO_SENTRY_DSN?: string;
    readonly SENTRY_DSN?: string;
  }
}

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
