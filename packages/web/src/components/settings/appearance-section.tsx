import { InfoIcon } from "@/components/icons";
import { useTheme, type Theme } from "@/components/theme-provider";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { setDeveloperMode, useDeveloperMode } from "@/hooks/use-developer-mode";

const OPTIONS: readonly { value: Theme; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const ON_OFF = [
  { value: "off", label: "Off" },
  { value: "on", label: "On" },
] as const;

export function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const developerMode = useDeveloperMode();
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-body2 font-medium text-text-primary">Theme</p>
          <p className="text-caption1 text-text-secondary">Kept on this browser.</p>
        </div>
        <SegmentedControl
          legend="Theme"
          options={OPTIONS}
          value={theme}
          onValueChange={setTheme}
          testId="theme-control"
          optionTestIdPrefix="theme"
        />
      </div>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <p className="text-body2 font-medium text-text-primary">Developer mode</p>
            <Popover>
              <PopoverTrigger asChild>
                <IconButton size="small" icon={<InfoIcon />} label="About developer mode" tooltip={false} />
              </PopoverTrigger>
              <PopoverContent align="start" data-testid="developer-mode-info">
                <p>
                  Developer mode shows the technical detail of an agent&apos;s work: the full input and output of tool
                  calls, the command in an approval, element selectors in comments, and the Code and Changes views of
                  an artifact.
                </p>
                <p className="mt-2 text-text-secondary">Leave it off for short summaries in plain words.</p>
              </PopoverContent>
            </Popover>
          </div>
          <p className="text-caption1 text-text-secondary">Kept on this browser.</p>
        </div>
        <SegmentedControl
          legend="Developer mode"
          options={ON_OFF}
          value={developerMode ? "on" : "off"}
          onValueChange={(v) => setDeveloperMode(v === "on")}
          testId="developer-mode-control"
          optionTestIdPrefix="developer-mode"
        />
      </div>
    </div>
  );
}
