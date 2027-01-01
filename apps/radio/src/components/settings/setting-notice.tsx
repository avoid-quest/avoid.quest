import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@avoid.quest/ui";
import { InfoIcon } from "lucide-react";
import type { ReactNode } from "react";

/** What one has to know before the settings below it, and what to do about it. */
export function SettingNotice({
  action,
  children,
  title,
}: {
  action?: ReactNode;
  children: ReactNode;
  title?: string;
}) {
  return (
    // oxlint-disable-next-line shadcn/no-restyle -- kit: an Alert keeps 8 px above and below its words; Settings' rows are airier, and so is this. An Alert with more room would replace this.
    <Alert className="py-2.5">
      <InfoIcon />
      {title ? <AlertTitle>{title}</AlertTitle> : null}
      <AlertDescription size="sm">{children}</AlertDescription>
      {action ? <AlertAction>{action}</AlertAction> : null}
    </Alert>
  );
}
