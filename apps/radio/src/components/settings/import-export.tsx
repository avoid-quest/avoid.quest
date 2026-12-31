// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import {
  Button,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
} from "@avoid.quest/ui";
import { useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { ImportPatchPreview } from "@/components/import-patch-preview";
import {
  copyShareUrlToClipboard,
  exportDatabase,
  generateShareUrl,
  getLastExportDate,
  importFromFile,
  importFromUrl,
  mergeImportedData,
  previewImportChanges,
  replaceImportedData,
} from "@/lib/db/export-import";
import type { DatabaseExport, ImportMode, ImportPreview } from "@/lib/types";

export function ImportExport({
  activePanel,
  resetContent,
}: {
  activePanel: "export" | "import" | "reset";
  resetContent: ReactNode;
}) {
  const [importMode, setImportMode] = useState<ImportMode>("merge");
  const [draft, setDraft] = useState<{
    data: DatabaseExport;
    preview: ImportPreview;
    source: string;
  } | null>(null);
  const importPreview = draft?.preview;
  const [isImporting, setIsImporting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportKind, setExportKind] = useState<"file" | "link" | null>(null);
  const [shareUrl, setShareUrl] = useState<string>("");
  const [importUrl, setImportUrl] = useState("");
  const [fileInputKey, setFileInputKey] = useState(0);

  const [lastExportDate, setLastExportDate] = useState(getLastExportDate);

  const handleExportFile = async () => {
    setIsExporting(true);

    setExportKind("file");
    await exportDatabase().finally(() => {
      setLastExportDate(getLastExportDate());
      setIsExporting(false);
      setExportKind(null);
    });
  };

  const handleGenerateShareUrl = async () => {
    setIsExporting(true);
    setExportKind("link");
    try {
      await copyShareUrlToClipboard();
      // Generate the URL for display
      const url = generateShareUrl();
      setShareUrl(url);
    } catch {
      toast.error("Couldn't create share link");
    }
    setIsExporting(false);
    setExportKind(null);
  };

  const handleFileImport = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    setDraft(null);
    setImportUrl("");
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    setIsImporting(true);
    try {
      const importData = await importFromFile(file);
      const preview = previewImportChanges(importData);
      setDraft({ data: importData, preview, source: file.name });
    } catch {
      toast.error("Couldn't read backup file");
    }
    setIsImporting(false);
  };

  const handleUrlImport = () => {
    setDraft(null);
    const url = importUrl;
    if (!url) {
      toast.error("Paste a share link first");
      return;
    }

    try {
      const importData = importFromUrl(url);
      const preview = previewImportChanges(importData);
      setDraft({ data: importData, preview, source: url });
    } catch {
      toast.error("Couldn't read share link");
    }
  };

  const handleApplyImport = async () => {
    const importData = draft?.data;
    if (!importData) {
      toast.error("Nothing to import");
      return;
    }

    setIsImporting(true);
    try {
      if (importMode === "replace") {
        await replaceImportedData(importData);
      } else {
        await mergeImportedData(importData);
      }

      // Clear state
      setDraft(null);

      setFileInputKey((key) => key + 1);
    } catch {
      // The import library already reports the failure.
    }
    setIsImporting(false);
  };

  const handleCancelImport = () => {
    setDraft(null);

    setFileInputKey((key) => key + 1);
  };
  const handleImportModeChange = (value: string) => {
    setImportMode(value === "replace" ? "replace" : "merge");
  };

  return (
    <div className="w-full">
      {activePanel === "export" && (
        <div className="space-y-4 py-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <Button
              className="w-full"
              disabled={isExporting}
              onClick={handleExportFile}
              size="sm"
              variant="outline"
            >
              {exportKind === "file" ? "Exporting…" : "Download backup"}
            </Button>
            <Button
              className="w-full"
              disabled={isExporting}
              onClick={handleGenerateShareUrl}
              size="sm"
            >
              {exportKind === "link" ? "Generating…" : "Create share link"}
            </Button>
          </div>

          {lastExportDate?.valueOf() && (
            <p className="text-muted-foreground text-xs tabular-nums">
              Last exported: {new Date(lastExportDate).toLocaleString()}
            </p>
          )}

          {shareUrl.trim() !== "" && (
            <div className="space-y-1.5">
              <Label htmlFor="share-url">Share link</Label>
              <Input
                className="font-mono md:text-xs"
                id="share-url"
                readOnly
                value={shareUrl}
              />
              <p className="text-muted-foreground text-xs">
                Share this link to import your stations elsewhere.
              </p>
            </div>
          )}
        </div>
      )}

      {activePanel === "import" && (
        <div className="space-y-3">
          <div className="grid gap-4 py-3 sm:grid-cols-2">
            <div className="space-y-3 border-b pb-4 sm:border-r sm:border-b-0 sm:pr-4 sm:pb-0">
              <h3 className="text-sm font-medium">From URL</h3>
              <div className="space-y-2">
                <Label htmlFor="import-url">Share link</Label>
                <form
                  className="space-y-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    handleUrlImport();
                  }}
                >
                  <Input
                    disabled={isImporting}
                    id="import-url"
                    onChange={(event) => {
                      setImportUrl(event.target.value);
                      setDraft(null);
                      setFileInputKey((key) => key + 1);
                    }}
                    placeholder="https://radio.avoid.quest/import#data=…"
                    type="url"
                    value={importUrl}
                  />
                  <Button
                    className="w-full"
                    disabled={isImporting}
                    size="sm"
                    type="submit"
                  >
                    {isImporting ? "Loading…" : "Preview"}
                  </Button>
                </form>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-medium">From file</h3>
              <div className="space-y-2">
                <Label htmlFor="import-file">Backup file</Label>
                <Input
                  accept=".json"
                  disabled={isImporting}
                  id="import-file"
                  key={fileInputKey}
                  onChange={handleFileImport}
                  type="file"
                />
              </div>
            </div>
          </div>

          {importPreview?.valueOf() && (
            <div className="border-t pt-3">
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <div className="bg-primary h-1.5 w-1.5 rounded-full" />
                  <h4 className="text-sm font-medium">Preview</h4>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                  <div>
                    <span className="text-muted-foreground">New:</span>
                    <span className="ml-1.5">{importPreview.newRadios}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Updated:</span>
                    <span className="ml-1.5">
                      {importPreview.updatedRadios}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Unchanged:</span>
                    <span className="ml-1.5">
                      {importPreview.unchangedRadios}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Settings:</span>
                    <span className="ml-1.5">
                      {importPreview.settingsChanged ? "Changed" : "No change"}
                    </span>
                  </div>
                  {importPreview.newSongs ? (
                    <div>
                      <span className="text-muted-foreground">
                        New found songs:
                      </span>
                      <span className="ml-1.5">{importPreview.newSongs}</span>
                    </div>
                  ) : null}
                </div>

                <ImportPatchPreview patch={importPreview.nodePatch} />

                <div className="space-y-2">
                  {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- The group below names it, as a label names only one control. */}
                  <Label id="import-mode-label">Mode</Label>
                  <RadioGroup
                    aria-labelledby="import-mode-label"
                    onValueChange={handleImportModeChange}
                    value={importMode}
                  >
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem id="merge" value="merge" />
                      <Label className="text-xs" htmlFor="merge">
                        Merge: update matching stations, add new ones hidden
                      </Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem id="replace" value="replace" />
                      <Label className="text-xs" htmlFor="replace">
                        Replace: overwrite the station list
                      </Label>
                    </div>
                  </RadioGroup>
                </div>

                <div className="flex gap-2">
                  <Button
                    className="flex-1"
                    disabled={isImporting}
                    onClick={handleApplyImport}
                    size="sm"
                  >
                    {isImporting ? "Importing…" : "Apply import"}
                  </Button>
                  <Button
                    disabled={isImporting}
                    onClick={handleCancelImport}
                    size="sm"
                    variant="outline"
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {activePanel === "reset" && resetContent}
    </div>
  );
}
