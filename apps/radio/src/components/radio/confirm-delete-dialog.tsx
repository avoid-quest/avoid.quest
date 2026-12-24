/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  useCloseOnBack,
} from "@avoid.quest/ui";

import type { Radio } from "@/lib/audio";
import { ignoreToastDismiss } from "@/lib/toast-layer";

type ConfirmDeleteDialogProps = {
  radio: Radio | null;
  onCancel: () => void;
  onConfirm: () => void;
};

export function ConfirmDeleteDialog({
  radio,
  onCancel,
  onConfirm,
}: ConfirmDeleteDialogProps) {
  useCloseOnBack(Boolean(radio), onCancel);
  const handleOpenChange = ignoreToastDismiss((open: boolean) => {
    if (!open) {
      onCancel();
    }
  });

  return (
    <AlertDialog onOpenChange={handleOpenChange} open={Boolean(radio)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Delete &ldquo;{radio?.name}&rdquo;?
          </AlertDialogTitle>
          <AlertDialogDescription>
            This can&apos;t be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            size="sm"
            variant="destructive"
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
