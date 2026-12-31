import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test";

import LZString from "lz-string";

import { radiosCollection } from "@/lib/collections/radios";
import { settingsCollection } from "@/lib/collections/settings";
import * as backups from "@/lib/db/export-import";
import { instanceOf, present } from "@/lib/test-values";

import { installSettingsTestDom } from "./settings-test-dom";

installSettingsTestDom();
const { cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");
const { ImportExport } = await import("./import-export");

// They import for real. The spies only say which of them did.
const merge = spyOn(backups, "mergeImportedData");
const replace = spyOn(backups, "replaceImportedData");
const failingPreview = spyOn(backups, "previewImportChanges");
const log = spyOn(console, "error").mockImplementation(() => undefined);
afterAll(() => {
  for (const spy of [merge, replace, failingPreview, log]) {
    spy.mockRestore();
  }
});

const station = (name: string) => ({
  enabled: true,
  id: name,
  isSystem: false,
  name,
  order: 0,
  streamUrl: `https://radio.example/${name}`,
});
const clearRadios = async () => {
  await radiosCollection.stateWhenReady();
  for (const id of radiosCollection.state.keys()) {
    radiosCollection.delete(id);
  }
};
/** An import takes the settings of its backup, too. */
const clearSettings = async () => {
  await settingsCollection.stateWhenReady();
  for (const id of settingsCollection.state.keys()) {
    settingsCollection.delete(id);
  }
};
beforeEach(async () => {
  await clearRadios();
  radiosCollection.insert(station("mine"));
});
afterEach(async () => {
  cleanup();
  merge.mockClear();
  replace.mockClear();
  await Promise.all([clearRadios(), clearSettings()]);
});

/** A backup with one station, by the name of the backup. */
const textOf = (backup: string) =>
  backup === "invalid"
    ? "{"
    : JSON.stringify({
        exportDate: "2026-04-16T00:00:00.000Z",
        radios: [station(backup)],
        settings: { player: { mode: "single" } },
        version: 1,
      });
const linkTo = (backup: string) =>
  `https://radio.test/import#data=${encodeURIComponent(LZString.compressToBase64(textOf(backup)))}`;

type Mode = "merge" | "replace";
const MODES = ["merge", "replace"] as const;
const EACH_WAY = (["file", "url"] as const).flatMap((source) =>
  MODES.map((mode) => [source, mode] as const)
);

const changeUrl = (view: ReturnType<typeof render>, backup: string) => {
  fireEvent.change(view.getByLabelText("Share link"), {
    target: { value: backup ? linkTo(backup) : "" },
  });
};
const previewUrl = (view: ReturnType<typeof render>) => {
  fireEvent.submit(
    present(view.getByRole("button", { name: "Preview" }).closest("form"))
  );
};
const selectFile = (view: ReturnType<typeof render>, backup: string) => {
  fireEvent.change(view.getByLabelText("Backup file"), {
    target: { files: [new File([textOf(backup)], `${backup}.json`)] },
  });
};

const selectMode = (view: ReturnType<typeof render>, mode: Mode) => {
  fireEvent.click(
    view.getByRole("radio", {
      name:
        mode === "merge"
          ? "Merge: update matching stations, add new ones hidden"
          : "Replace: overwrite the station list",
    })
  );
};
const apply = async (
  view: ReturnType<typeof render>,
  mode: Mode,
  backup: string
) => {
  fireEvent.click(await view.findByRole("button", { name: "Apply import" }));
  // Merging keeps the station that was there already.
  await waitFor(() =>
    expect(
      [...radiosCollection.state.values()].map(({ name }) => name).toSorted()
    ).toEqual(mode === "merge" ? [backup, "mine"] : [backup])
  );
  expect(mode === "merge" ? merge : replace).toHaveBeenCalledTimes(1);
  expect(mode === "merge" ? replace : merge).not.toHaveBeenCalled();
};

test.each(
  MODES.flatMap(
    (mode) =>
      [
        [mode, "backup-b"],
        [mode, "empty"],
      ] as const
  )
)(
  "url %s: editing the previewed link to %s requires a new preview",
  async (mode, edited) => {
    const editedUrl = edited === "empty" ? "" : edited;
    const view = render(
      <ImportExport activePanel="import" resetContent={null} />
    );
    changeUrl(view, "backup-a");
    previewUrl(view);
    await view.findByRole("button", { name: "Apply import" });
    selectMode(view, mode);

    changeUrl(view, editedUrl);
    expect(view.queryByRole("button", { name: "Apply import" })).toBeNull();
    expect(view.queryByRole("heading", { name: "Preview" })).toBeNull();
    expect(merge).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();

    if (!editedUrl) {
      changeUrl(view, "backup-b");
    }
    previewUrl(view);
    await apply(view, mode, "backup-b");
  }
);

test.each(EACH_WAY)(
  "%s %s: unchanged source applies the previewed backup",
  async (source, mode) => {
    const view = render(
      <ImportExport activePanel="import" resetContent={null} />
    );
    if (source === "file") {
      selectFile(view, "backup-a");
    } else {
      changeUrl(view, "backup-a");
      previewUrl(view);
    }
    await view.findByRole("button", { name: "Apply import" });
    expect(view.getByText("New:").parentElement?.textContent).toBe("New:1");
    selectMode(view, mode);
    await apply(view, mode, "backup-a");
    // What is merged in comes hidden, as its description says.
    expect(
      [...radiosCollection.state.values()].find(
        ({ name }) => name === "backup-a"
      )?.enabled
    ).toBe(mode === "replace");
  }
);

test.each(EACH_WAY)(
  "%s %s: switching sources invalidates the old preview",
  async (source, mode) => {
    const view = render(
      <ImportExport activePanel="import" resetContent={null} />
    );
    if (source === "file") {
      selectFile(view, "backup-a");
    } else {
      changeUrl(view, "backup-a");
      previewUrl(view);
    }
    await view.findByRole("button", { name: "Apply import" });
    selectMode(view, mode);

    if (source === "file") {
      changeUrl(view, "backup-b");
      expect(
        instanceOf(HTMLInputElement, view.getByLabelText("Backup file")).files
          ?.length
      ).toBe(0);
      expect(view.queryByRole("button", { name: "Apply import" })).toBeNull();
      expect(view.queryByRole("heading", { name: "Preview" })).toBeNull();
      expect(merge).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
      previewUrl(view);
    } else {
      selectFile(view, "backup-b");
      expect(view.queryByRole("button", { name: "Apply import" })).toBeNull();
      expect(
        instanceOf(HTMLInputElement, view.getByLabelText("Share link")).value
      ).toBe("");
    }
    await apply(view, mode, "backup-b");
  }
);

test.each(MODES)(
  "file %s: selecting another file previews and applies the new backup",
  async (mode) => {
    const view = render(
      <ImportExport activePanel="import" resetContent={null} />
    );
    selectFile(view, "backup-a");
    await view.findByRole("button", { name: "Apply import" });
    selectMode(view, mode);
    selectFile(view, "backup-b");
    expect(view.queryByRole("button", { name: "Apply import" })).toBeNull();
    expect(merge).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    await apply(view, mode, "backup-b");
  }
);

test.each(
  EACH_WAY.flatMap(
    ([source, mode]) =>
      [
        [source, mode, "read"],
        [source, mode, "preview"],
      ] as const
  )
)(
  "%s %s: failed %s removes the previous actionable backup",
  async (source, mode, failure) => {
    const view = render(
      <ImportExport activePanel="import" resetContent={null} />
    );
    const preview = (backup: string) => {
      if (source === "file") {
        selectFile(view, backup);
      } else {
        changeUrl(view, backup);
        previewUrl(view);
      }
    };
    preview("backup-a");
    await view.findByRole("button", { name: "Apply import" });
    selectMode(view, mode);
    if (failure === "preview") {
      failingPreview.mockImplementationOnce(() => {
        throw new Error("invalid preview");
      });
    }
    preview(failure === "read" ? "invalid" : "backup-b");
    await waitFor(() =>
      expect(view.queryByRole("button", { name: "Apply import" })).toBeNull()
    );
    await waitFor(() =>
      expect(
        view.getByRole("button", { name: "Preview" }).hasAttribute("disabled")
      ).toBe(false)
    );
    expect(merge).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    // A subsequent good preview still applies the selected mode and data.
    preview("backup-a");
    await apply(view, mode, "backup-a");
  }
);
