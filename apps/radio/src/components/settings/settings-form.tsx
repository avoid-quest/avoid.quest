// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import GitHubIcon from "@avoid.quest/brand/github-icon";
import { isMidiPossible } from "@avoid.quest/media/midi";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  buttonVariants,
  DrawerClose,
  Field,
  FieldLabel,
  FieldTitle,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleGroup,
  ToggleGroupItem,
  useIsMobile,
} from "@avoid.quest/ui";
import {
  DatabaseIcon,
  MonitorIcon,
  MoonIcon,
  RadioIcon,
  RotateCcwIcon,
  Settings2Icon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SunIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { Suspense, useState } from "react";
import { toast } from "sonner";

import { LazyBoundary, lazyWithRetry } from "@/components/lazy-recovery";
import { setRestoreStateOnLoad } from "@/lib/collections";
import type { SettingsRecord } from "@/lib/collections";
import { useSettings } from "@/lib/hooks/use-settings";
import { resetAllSettings } from "@/lib/settings";

import { LoadingFallback, RadioManagement } from "./radio-management";

const ImportExport = lazyWithRetry(() =>
  import("./import-export").then((mod) => ({ default: mod.ImportExport }))
);
const AudioSettings = lazyWithRetry(() =>
  import("./audio-settings").then((mod) => ({ default: mod.AudioSettings }))
);
const MidiSettings = lazyWithRetry(() =>
  import("./midi-settings").then((mod) => ({ default: mod.MidiSettings }))
);

type SettingsSection = "general" | "radios" | "playback" | "midi" | "data";

type DataPanel = "export" | "import" | "reset";

const DATA_PANELS: { label: string; value: DataPanel }[] = [
  { label: "Export", value: "export" },
  { label: "Import", value: "import" },
  { label: "Reset", value: "reset" },
];

const THEMES: { icon: LucideIcon; label: string; value: string }[] = [
  { icon: SunIcon, label: "Light", value: "light" },
  { icon: MoonIcon, label: "Dark", value: "dark" },
  { icon: MonitorIcon, label: "System", value: "system" },
];

const DATA_PANEL_GUIDANCE: Record<DataPanel, string> = {
  export:
    "Stations and playback settings stay in this browser. Download a backup or create a link containing the same data—nothing is uploaded.",
  import:
    "Nothing changes until Apply. Both modes import playback settings; Merge keeps station order and enabled states.",
  reset: "",
};

type SectionDefinition = {
  key: SettingsSection;
  label: string;
  icon: LucideIcon;
};

const SETTINGS_SECTIONS: SectionDefinition[] = [
  { icon: SettingsIcon, key: "general", label: "General" },
  { icon: RadioIcon, key: "radios", label: "Radios" },
  { icon: Settings2Icon, key: "playback", label: "Playback" },
  { icon: SlidersHorizontalIcon, key: "midi", label: "MIDI" },
  { icon: DatabaseIcon, key: "data", label: "Data" },
];

function getInitialSection(defaultTab?: string): SettingsSection {
  if (defaultTab === "player" || defaultTab === "audio") {
    return "playback";
  }
  if (
    defaultTab === "import-export" ||
    defaultTab === "export" ||
    defaultTab === "import" ||
    defaultTab === "reset"
  ) {
    return "data";
  }
  if (
    defaultTab === "general" ||
    defaultTab === "playback" ||
    defaultTab === "data"
  ) {
    return defaultTab;
  }
  return defaultTab === "midi" ? "midi" : "radios";
}

function getInitialDataPanel(defaultTab?: string): DataPanel {
  if (defaultTab === "reset") {
    return "reset";
  }
  return defaultTab === "import" ? "import" : "export";
}

function SettingRow({
  title,
  control,
  controlId,
  icon: Icon,
}: {
  title: string;
  control: React.ReactNode;
  /** The control's id, so the title is its accessible name. Without one the
   * control must name itself. */
  controlId?: string;
  icon?: LucideIcon;
}) {
  const content = (
    <>
      {Icon ? <Icon className="text-muted-foreground size-3.5" /> : null}
      {title}
    </>
  );
  return (
    <Field className="py-3" orientation="horizontal">
      {controlId ? (
        <FieldLabel className="items-center font-medium" htmlFor={controlId}>
          {content}
        </FieldLabel>
      ) : (
        <FieldTitle>{content}</FieldTitle>
      )}
      {control}
    </Field>
  );
}

const handleRestoreStateToggle = (checked: boolean) => {
  try {
    setRestoreStateOnLoad(checked);
  } catch {
    toast.error("Couldn't save setting");
  }
};

function GeneralSettings({ settings }: Pick<SectionContentProps, "settings">) {
  const { theme, setTheme } = useTheme();
  const handleThemeChange = (values: string[]) => {
    // Pressing the selected item again would otherwise clear the choice.
    const [value] = values;
    if (value) {
      setTheme(value);
    }
  };
  return (
    <div className="divide-y">
      <SettingRow
        control={
          <ToggleGroup
            aria-label="Theme"
            onValueChange={handleThemeChange}
            size="sm"
            spacing={0}
            value={[theme ?? "system"]}
            variant="outline"
          >
            {THEMES.map(({ icon: Icon, label, value }) => (
              <ToggleGroupItem className="gap-1.5" key={value} value={value}>
                <Icon className="size-3.5" />
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        }
        title="Theme"
      />
      <SettingRow
        control={
          <Switch
            checked={settings.player.restoreStateOnLoad !== false}
            id="restore-state"
            onCheckedChange={handleRestoreStateToggle}
          />
        }
        controlId="restore-state"
        title="Restore playback state"
      />
      <SettingRow
        control={
          <span className="text-muted-foreground font-mono text-xs">
            v{__APP_VERSION__}
          </span>
        }
        title="Version"
      />
      <div className="text-muted-foreground flex flex-wrap items-center gap-1.5 py-3 text-xs">
        <a
          aria-label="avoid.quest on GitHub"
          className={buttonVariants({
            className: "-ml-1.5",
            size: "icon-sm",
            variant: "ghost",
          })}
          href="https://github.com/avoid-quest/avoid.quest"
          title="GitHub"
        >
          <GitHubIcon className="size-4" />
        </a>
        <a
          className="focus-visible:ring-ring/50 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3"
          href="/legal/"
        >
          Source and licenses
        </a>
      </div>
    </div>
  );
}

function ResetSettings({
  isResetting,
  showResetDialog,
  onResetDialogChange,
  onReset,
}: Pick<
  SectionContentProps,
  "isResetting" | "showResetDialog" | "onResetDialogChange" | "onReset"
>) {
  return (
    <div className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center">
      <span className="text-sm">
        Reset stations and playback settings to defaults
      </span>
      <AlertDialog onOpenChange={onResetDialogChange} open={showResetDialog}>
        <AlertDialogTrigger render={<Button size="sm" variant="destructive" />}>
          <RotateCcwIcon /> Reset
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset stations and playback?</AlertDialogTitle>
            <AlertDialogDescription>
              Stations, playback settings, and saved sessions will return to
              their defaults. MIDI mappings are kept. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isResetting} size="sm">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={isResetting}
              onClick={onReset}
              size="sm"
              variant="destructive"
            >
              {isResetting ? "Resetting…" : "Reset"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SectionContent({
  section,
  dataPanel,
  onDataPanelChange,
  ...props
}: SectionContentProps) {
  if (section === "general") {
    return <GeneralSettings settings={props.settings} />;
  }
  if (section === "radios") {
    return <RadioManagement />;
  }
  if (section === "playback") {
    return (
      <LazyBoundary key="playback" label="playback settings">
        <Suspense fallback={<LoadingFallback />}>
          <AudioSettings />
        </Suspense>
      </LazyBoundary>
    );
  }
  if (section === "midi") {
    return (
      <LazyBoundary key="midi" label="MIDI settings">
        <Suspense fallback={<LoadingFallback />}>
          <MidiSettings />
        </Suspense>
      </LazyBoundary>
    );
  }
  const handleDataPanelChange = (value: string) => {
    if (value === "export" || value === "import" || value === "reset") {
      onDataPanelChange(value);
    }
  };

  return (
    <div className="space-y-3">
      <Tabs onValueChange={handleDataPanelChange} value={dataPanel}>
        <TabsList className="data-horizontal:h-control" size="xs">
          {DATA_PANELS.map((panel) => (
            <TabsTrigger key={panel.value} value={panel.value}>
              <span className="px-1.5">{panel.label}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        {DATA_PANELS.filter((panel) => panel.value !== dataPanel).map(
          (panel) => (
            <TabsContent
              hidden
              keepMounted
              key={panel.value}
              value={panel.value}
            />
          )
        )}
        <TabsContent value={dataPanel}>
          {DATA_PANEL_GUIDANCE[dataPanel] ? (
            <p className="text-muted-foreground text-xs">
              {DATA_PANEL_GUIDANCE[dataPanel]}
            </p>
          ) : null}
          <LazyBoundary label="data settings">
            <Suspense fallback={<LoadingFallback />}>
              <ImportExport
                activePanel={dataPanel}
                resetContent={<ResetSettings {...props} />}
              />
            </Suspense>
          </LazyBoundary>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export function SettingsForm({
  settings: passedSettings,
  defaultTab,
}: {
  settings?: SettingsRecord;
  defaultTab?: string;
}) {
  const { data: liveSettings } = useSettings();
  const settings = liveSettings || passedSettings;
  const [active, setActive] = useState<SettingsSection>(() =>
    getInitialSection(defaultTab)
  );
  const [dataPanel, setDataPanel] = useState<DataPanel>(() =>
    getInitialDataPanel(defaultTab)
  );
  const [isResetting, setIsResetting] = useState(false);
  const [showResetDialog, setShowResetDialog] = useState(false);

  const handleReset = async () => {
    setIsResetting(true);
    try {
      await resetAllSettings();
      setShowResetDialog(false);
      toast.success("Stations and playback reset");
    } catch {
      toast.error("Couldn't reset");
    }
    setIsResetting(false);
  };
  // The section list is a column from md up: arrow keys follow its layout.
  const isMobile = useIsMobile();
  const sections = SETTINGS_SECTIONS.filter(
    ({ key }) => key !== "midi" || isMidiPossible()
  );
  const handleSectionChange = (value: string) => {
    const matched = sections.find((section) => section.key === value);
    if (matched) {
      setActive(matched.key);
    }
  };

  if (!settings) {
    return <LoadingFallback />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Tabs
        className="min-h-0 flex-1 flex-col md:flex-row"
        onValueChange={handleSectionChange}
        orientation={isMobile ? "horizontal" : "vertical"}
        value={active}
      >
        <div className="flex shrink-0 flex-col md:w-40">
          <TabsList
            // A line has no edge: what the list keeps free around its tabs would only push them in.
            className="data-horizontal:h-control grid w-full auto-cols-fr grid-flow-col md:-m-0.75 md:flex md:w-auto md:flex-col md:items-stretch"
            size="xs"
            variant={isMobile ? "default" : "line"}
          >
            {sections.map((section) => {
              const Icon = section.icon;
              return (
                <TabsTrigger
                  className="min-w-0"
                  key={section.key}
                  value={section.key}
                >
                  <span className="-mx-0.5 flex min-w-0 items-center gap-1.5 md:mx-1.5 md:my-1">
                    <Icon className="hidden size-3.5 shrink-0 md:block" />
                    <span className="truncate">{section.label}</span>
                  </span>
                </TabsTrigger>
              );
            })}
          </TabsList>
        </div>

        <div className="-mx-1 mt-1 min-h-0 flex-1 overflow-y-auto border-t px-1 pt-3 md:mt-0 md:mr-0 md:ml-1 md:border-t-0 md:border-l md:pt-0 md:pr-1 md:pl-4">
          {sections
            .filter((section) => section.key !== active)
            .map((section) => (
              <TabsContent
                hidden
                keepMounted
                key={section.key}
                value={section.key}
              />
            ))}
          <TabsContent value={active}>
            <SectionContent
              dataPanel={dataPanel}
              isResetting={isResetting}
              onDataPanelChange={setDataPanel}
              onReset={handleReset}
              onResetDialogChange={setShowResetDialog}
              section={active}
              settings={settings}
              showResetDialog={showResetDialog}
            />
          </TabsContent>
        </div>
      </Tabs>

      <div className="flex items-center gap-3">
        <DrawerClose
          render={
            <Button
              className="flex-1 md:ml-auto md:flex-none"
              size="sm"
              variant="outline"
            />
          }
        >
          Close
        </DrawerClose>
      </div>
    </div>
  );
}

type SectionContentProps = {
  section: SettingsSection;
  dataPanel: DataPanel;
  settings: SettingsRecord;
  isResetting: boolean;
  showResetDialog: boolean;
  onResetDialogChange: (open: boolean) => void;
  onReset: () => Promise<void>;
  onDataPanelChange: (panel: DataPanel) => void;
};
