import type { readRows as readRowsType } from "@/lib/collections/stored-rows";

type Stored = Record<string, unknown> & { id: string | number };

/**
 * Runs in the page before the app is there, as text (first-screen.tsx), so it
 * can use only its arguments. Shows the mode this browser left in and its own
 * stations, marks the one that is pressed, and gets what the app opens with.
 */
export function startFirstScreen(
  screen: HTMLElement,
  formatLocation: (place?: string, country?: string) => string,
  readRows: typeof readRowsType,
  openingFiles: Partial<Record<string, readonly string[]>>
) {
  const list = screen.querySelector<HTMLElement>("[data-stations]");
  const template = list?.firstElementChild;
  if (!(list && template)) {
    return;
  }

  // As the app reads them. Text it can't read at all counts as nothing.
  const read = (storage: "localStorage" | "sessionStorage", key: string) => {
    try {
      const { rows } = readRows<Stored>(
        JSON.parse(window[storage].getItem(key) ?? ""),
        ({ id }) => id
      );
      return Object.values(rows).map((row) => (row as { data: Stored }).data);
    } catch {
      return [];
    }
  };
  const text = (value: unknown) =>
    typeof value === "string" ? value : undefined;
  // Equal numbers go by id, as in the app's own list.
  const byNumber = (key: string) => (a: Stored, b: Stored) =>
    (Number(a[key]) || 0) - (Number(b[key]) || 0) ||
    (String(a.id) < String(b.id) ? -1 : 1);

  const settings = read("localStorage", "radio-app-settings").find(
    ({ id }) => id === "app-settings"
  );
  const player = settings?.player as Stored | undefined;
  const mode = player?.mode === "multiple" ? "node" : player?.mode;
  if (mode === "dj" || mode === "node") {
    for (const part of screen.querySelectorAll<HTMLElement>("[data-mode]")) {
      part.hidden = part.dataset.mode !== mode;
    }
  }

  const { document } = window;
  const files =
    openingFiles[mode === "dj" || mode === "node" ? mode : "single"];
  // After the first paint, which so many links would hold up. Safari before 17 knows no such links, and
  // the app would take the files for asked for: there it looks for them itself, as it always did.
  window.setTimeout(() => {
    for (const href of files ?? []) {
      const link = document.createElement("link");
      if (!link.relList.supports("modulepreload")) {
        return;
      }
      link.setAttribute("fetchpriority", "low");
      link.href = href;
      link.rel = "modulepreload";
      document.head.appendChild(link);
    }
  }, 0);

  const drawRow = (station: Stored) => {
    const row = template.cloneNode(true) as HTMLElement;
    const [name, details] = row.querySelectorAll("p");
    const button = row.querySelector("button");
    if (name && details && button) {
      button.dataset.station = String(station.id);
      name.textContent = String(station.name ?? "");
      details.textContent =
        formatLocation(text(station.placeTitle), text(station.countryTitle)) ||
        (text(station.description)?.trim() ?? "");
      details.hidden = !details.textContent;
    }
    return row;
  };
  const session = read("sessionStorage", "radio-session-radios")
    .sort(byNumber("addedAt"))
    .reverse();
  const sessionIds = new Set(session.map(({ id }) => id));
  const saved = read("localStorage", "radio-app-radios");
  // Nobody scrolls past a hundred stations before the app is there.
  const own = saved
    .filter(({ enabled, id }) => enabled === true && !sessionIds.has(id))
    .sort(byNumber("order"))
    .slice(0, 100);
  list.replaceChildren(
    ...session.map(drawRow),
    // A first visit keeps the default stations the server drew.
    ...(saved.length > 0 ? own.map(drawRow) : list.children)
  );
  screen.classList.remove("invisible");

  const press = (button?: Element | null | false) => {
    if (button) {
      list.querySelector("[aria-current]")?.removeAttribute("aria-current");
      button.setAttribute("aria-current", "true");
    }
  };
  list.addEventListener("click", ({ target }) =>
    press(target instanceof Element && target.closest("button"))
  );

  // In the middle of a deploy the page may load again before the app is there.
  const key = "radio-first-screen";
  const search = screen.querySelector("input");
  try {
    const { pressed, query } = JSON.parse(
      window.sessionStorage.getItem(key) ?? "{}"
    );
    window.sessionStorage.removeItem(key);
    press(
      [...list.querySelectorAll("button")].find(
        ({ dataset }) => dataset.station === pressed
      )
    );
    if (search && query) {
      search.value = query;
    }
  } catch {
    // Then it starts as any other page.
  }
  window.addEventListener("pagehide", ({ persisted }) => {
    if (screen.isConnected && !persisted) {
      const pressed = list.querySelector<HTMLElement>("[aria-current]");
      window.sessionStorage.setItem(
        key,
        JSON.stringify({
          pressed: pressed?.dataset.station,
          query: search?.value,
        })
      );
    }
  });
}
