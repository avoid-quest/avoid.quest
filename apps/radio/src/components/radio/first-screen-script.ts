import type { readRows as readRowsType } from "@/lib/collections/stored-rows";

type Stored = Record<string, unknown> & { id: string | number };

/**
 * Runs in the page before the app is there, as text (first-screen.tsx), so it
 * can use only its arguments. Shows the mode this browser left in and its own
 * stations with what is still on there, marks the one that is pressed, and gets
 * what the app opens with.
 */
export function startFirstScreen(
  screen: HTMLElement,
  formatLocation: (place?: string, country?: string) => string,
  readRows: typeof readRowsType,
  openingFiles: Partial<Record<string, readonly string[]>>,
  squareLogos: Partial<Record<string, string>>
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
      return Object.values(rows).map(({ data }) => data);
    } catch {
      return [];
    }
  };
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- the page carries this function as text, so what it uses is in it
  const text = (value: unknown) =>
    typeof value === "string" ? value : undefined;
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- as above
  const field = (value: unknown, name: string): unknown =>
    typeof value === "object" && value !== null
      ? Reflect.get(value, name)
      : undefined;
  // Equal numbers go by id, as in the app's own list.
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- as above
  const byNumber = (key: string) => (a: Stored, b: Stored) =>
    (Number(a[key]) || 0) - (Number(b[key]) || 0) ||
    (String(a.id) < String(b.id) ? -1 : 1);

  const settings = read("localStorage", "radio-app-settings").find(
    ({ id }) => id === "app-settings"
  );
  const savedMode = field(settings?.player, "mode");
  const mode = savedMode === "multiple" ? "node" : savedMode;
  if (mode === "dj" || mode === "node") {
    for (const part of screen.querySelectorAll<HTMLElement>("[data-mode]")) {
      part.hidden = part.dataset.mode !== mode;
    }
  }

  const { document } = window;
  const files =
    openingFiles[mode === "dj" || mode === "node" ? mode : "single"];
  /** Only what can be seen: the app gets the others when somebody scrolls. */
  function drawPictures() {
    const { bottom } = list?.getBoundingClientRect() ?? { bottom: 0 };
    for (const picture of pictures) {
      if (picture.row.getBoundingClientRect().top < bottom) {
        drawPicture(picture);
      }
    }
  }

  // After the first paint, which so many links would hold up. Safari before 17 knows no such links, and
  // the app would take the files for asked for: there it looks for them itself, as it always did.
  window.setTimeout(() => {
    let last: HTMLLinkElement | undefined;
    for (const href of files ?? []) {
      const link = document.createElement("link");
      if (!link.relList.supports("modulepreload")) {
        break;
      }
      last = link;
      link.setAttribute("fetchpriority", "low");
      link.href = href;
      link.rel = "modulepreload";
      document.head.appendChild(link);
    }
    // A browser loads about ten things of this kind at a time, and the app's own files go first.
    if (last) {
      last.addEventListener("load", drawPictures);
      last.addEventListener("error", drawPictures);
    } else {
      drawPictures();
    }
  }, 0);

  let onAir: unknown;
  try {
    onAir = JSON.parse(
      window.localStorage.getItem("radio-last-on-air") ?? "null"
    );
  } catch {
    // Then each row says where the station is.
  }
  const pictures: { row: Element; src: string; style: string }[] = [];
  /** In place of the sign that stands there, once all of it can be drawn. */
  const drawPicture = ({ row, src, style }: (typeof pictures)[number]) => {
    const place = row.querySelector("[data-slot=media-artwork]");
    const image = document.createElement("img");
    image.alt = "";
    image.className = "absolute inset-0 size-full";
    image.style.cssText = style;
    image.referrerPolicy = "no-referrer";
    image.setAttribute("fetchpriority", "low");
    image.src = src;
    image.decode().then(
      () => place?.replaceChildren(image),
      () => undefined
    );
  };

  const drawRow = (station: Stored) => {
    const row = document.importNode(template, true);
    const last = field(onAir, text(station.streamUrl) ?? "");
    const show = Number(field(last, "endsAt")) > Date.now() ? last : undefined;
    const logo = text(station.logoUrl) ?? "";
    const picture = text(field(show, "picture"));
    const square = squareLogos[logo];
    const src = picture ?? square ?? logo;
    if (src) {
      // As the app draws them (radio-logo.tsx): the place has some room around a logo of any shape.
      const full = "object-fit:cover;padding:0";
      const logoStyle = square ? `${full};scale:1.35` : "";
      pictures.push({ row, src, style: picture ? full : logoStyle });
    }
    const [name, details] = row.querySelectorAll("p");
    const button = row.querySelector("button");
    if (name && details && button) {
      button.dataset.station = String(station.id);
      name.textContent =
        typeof station.name === "number"
          ? String(station.name)
          : (text(station.name) ?? "");
      details.textContent =
        text(field(show, "line")) ||
        formatLocation(text(station.placeTitle), text(station.countryTitle)) ||
        (text(station.description)?.trim() ?? "");
      details.hidden = !details.textContent;
    }
    return row;
  };
  const session = read("sessionStorage", "radio-session-radios")
    .toSorted(byNumber("addedAt"))
    .toReversed();
  const sessionIds = new Set(session.map(({ id }) => id));
  const saved = read("localStorage", "radio-app-radios");
  // Nobody scrolls past a hundred stations before the app is there.
  const own = saved
    .filter(({ enabled, id }) => enabled === true && !sessionIds.has(id))
    .toSorted(byNumber("order"))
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
    const left: unknown = JSON.parse(
      window.sessionStorage.getItem(key) ?? "null"
    );
    window.sessionStorage.removeItem(key);
    press(
      [...list.querySelectorAll("button")].find(
        ({ dataset }) => dataset.station === field(left, "pressed")
      )
    );
    const query = text(field(left, "query"));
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
