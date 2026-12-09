import { buttonVariants, cn } from "@avoid.quest/ui";

import GitHubIcon from "./github-icon.js";

export function LegalPage({ sourceRevision }: { sourceRevision?: string }) {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-8 px-6 py-10 text-sm">
      <nav
        aria-label="Source navigation"
        className="flex items-center justify-between"
      >
        <a className={buttonVariants({ variant: "ghost" })} href="/">
          Back to avoid.quest
        </a>
        <a
          aria-label="avoid.quest on GitHub"
          className={buttonVariants({ size: "icon", variant: "ghost" })}
          href="https://github.com/avoid-quest/avoid.quest"
          title="GitHub"
        >
          <GitHubIcon />
        </a>
      </nav>

      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          Source and licenses
        </h1>
        <p className="text-muted-foreground leading-relaxed">
          Original code is MIT. Radio incorporates openDAW and is distributed
          under AGPL-3.0-or-later; its original MIT portions retain their MIT
          terms. Third-party code, fonts, and assets keep their own licenses.
        </p>
      </header>

      <ul className="space-y-1">
        {!!sourceRevision && (
          <li className="flex flex-wrap items-baseline gap-x-3">
            <a
              className={cn(
                buttonVariants({ variant: "link" }),
                "h-auto px-0 py-1"
              )}
              download
              href="/legal/source.tar.gz"
            >
              Download this version’s source
            </a>
            <a
              className={cn(
                buttonVariants({ variant: "link" }),
                "text-muted-foreground h-auto px-0 py-1 font-mono text-xs"
              )}
              href={`https://github.com/avoid-quest/avoid.quest/tree/${sourceRevision}`}
              title={`Source revision ${sourceRevision}`}
            >
              {sourceRevision.slice(0, 8)}
            </a>
          </li>
        )}
        {[
          ["License scopes", "/legal/LICENSING.md"],
          ["MIT license", "/legal/LICENSE"],
          ["GNU AGPL version 3", "/legal/LICENSES/AGPL-3.0-or-later.txt"],
          [
            "Third-party notices and source links",
            "/legal/THIRD_PARTY_NOTICES.md",
          ],
          ["Dependency license texts", "/legal/dependencies.txt"],
          [
            "openDAW WASM dependency licenses",
            "/legal/LICENSES/opendaw-rust-dependencies.txt",
          ],
        ].map(([label, href]) => (
          <li key={href}>
            <a
              className={cn(
                buttonVariants({ variant: "link" }),
                "h-auto px-0 py-1 text-left whitespace-normal"
              )}
              href={href}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
      {!!sourceRevision && (
        <p className="text-muted-foreground text-xs leading-relaxed">
          Build instructions are included in the source archive. Third-party
          notices link to the matching upstream sources and build details.
        </p>
      )}
    </div>
  );
}
