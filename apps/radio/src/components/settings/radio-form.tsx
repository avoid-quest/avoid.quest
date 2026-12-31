// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import {
  Button,
  DialogFooter,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSet,
  Input,
  Textarea,
} from "@avoid.quest/ui";
import { zodResolver } from "@hookform/resolvers/zod";
import { useController, useForm, useWatch } from "react-hook-form";
import type { Control } from "react-hook-form";
import { toast } from "sonner";

import type { Radio } from "@/lib/audio";
import { whyNotSaved } from "@/lib/browser-storage";
import { updateRadio } from "@/lib/hooks/use-radios";
import { radioSchema } from "@/lib/schemas/radio-schema";
import type { RadioFormData } from "@/lib/schemas/radio-schema";
import { stationIntake } from "@/lib/stations/external-station-workflow";
import { notifyStationSave } from "@/lib/stations/station-save-notification";

import { RadioFieldPreview } from "./radio-field-preview";

type RadioFormProps = {
  mode: "create" | "edit";
  radio?: Radio;
  onSuccess: () => void;
  onCancel: () => void;
};

const handleFormSubmit = async (
  data: RadioFormData,
  mode: "create" | "edit",
  radio: Radio | undefined,
  onSuccess: () => void
) => {
  try {
    if (mode === "create") {
      const result = await stationIntake.save({
        fields: data,
        origin: "manual",
      });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      notifyStationSave(result.data, `Added "${data.name}"`);
    } else if (mode === "edit" && radio?.id) {
      // An edited default station is the user's now; sync must not revert it.
      await updateRadio(String(radio.id), { ...data, isSystem: false });
      toast.success(`Saved "${data.name}"`);
    }
    onSuccess();
  } catch (error) {
    toast.error(
      mode === "create"
        ? "Couldn't add station"
        : whyNotSaved(error, "Couldn't save station")
    );
  }
};

const getFormDefaultValues = (radio: Radio | undefined): RadioFormData => ({
  description: radio?.description ?? "",
  logoUrl: radio?.logoUrl ?? "",
  name: radio?.name ?? "",
  streamUrl: radio?.streamUrl ?? "",
  websiteUrl: radio?.websiteUrl ?? "",
});

type RadioFormFieldName = keyof Pick<
  RadioFormData,
  "description" | "logoUrl" | "name" | "streamUrl" | "websiteUrl"
>;

type RadioFormFieldProps = {
  control: Control<RadioFormData>;
  label: string;
  multiline?: boolean;
  name: RadioFormFieldName;
  placeholder: string;
};

function RadioFormField({
  control,
  label,
  multiline = false,
  name,
  placeholder,
}: RadioFormFieldProps) {
  const { field, fieldState } = useController({ control, name });
  const inputProps = {
    "aria-invalid": fieldState.invalid,
    id: field.name,
    placeholder,
    ...field,
  };

  return (
    <Field data-invalid={fieldState.invalid}>
      <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
      {multiline ? (
        <Textarea className="min-h-20" {...inputProps} />
      ) : (
        <Input {...inputProps} />
      )}
      {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
    </Field>
  );
}

function getSubmitLabel(isSubmitting: boolean, mode: "create" | "edit") {
  if (mode === "create") {
    return isSubmitting ? "Adding…" : "Add station";
  }
  return isSubmitting ? "Saving…" : "Save";
}

export function RadioForm({
  mode,
  radio,
  onSuccess,
  onCancel,
}: RadioFormProps) {
  const form = useForm<RadioFormData>({
    defaultValues: getFormDefaultValues(radio),
    resolver: zodResolver(radioSchema),
  });

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) =>
    form.handleSubmit((data) => handleFormSubmit(data, mode, radio, onSuccess))(
      event
    );
  const { control } = form;
  const watchedName = useWatch({ control, name: "name" });
  const watchedLogoUrl = useWatch({ control, name: "logoUrl" });
  const watchedStreamUrl = useWatch({ control, name: "streamUrl" });
  const showPreviews = mode === "edit";
  const submitLabel = getSubmitLabel(form.formState.isSubmitting, mode);

  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      <FieldSet>
        <FieldGroup>
          <RadioFormField
            control={control}
            label="Name"
            name="name"
            placeholder="Radio station name"
          />

          <RadioFormField
            control={control}
            label="Stream URL"
            name="streamUrl"
            placeholder="https://example.com/stream.mp3"
          />

          <RadioFormField
            control={control}
            label="Logo URL"
            name="logoUrl"
            placeholder="https://example.com/logo.png"
          />

          <RadioFormField
            control={control}
            label="Description"
            multiline
            name="description"
            placeholder="Radio station description"
          />

          <RadioFormField
            control={control}
            label="Website URL"
            name="websiteUrl"
            placeholder="https://example.com"
          />
        </FieldGroup>
      </FieldSet>
      {showPreviews ? (
        <div className="space-y-3 border-t pt-4">
          <h4 className="text-sm font-medium">Preview</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            {watchedLogoUrl ? (
              <div className="space-y-1">
                <div className="text-muted-foreground text-xs font-medium">
                  Logo
                </div>
                <RadioFieldPreview
                  field="logoUrl"
                  radioName={watchedName || radio?.name || "Radio"}
                  value={watchedLogoUrl}
                />
              </div>
            ) : null}

            {watchedStreamUrl ? (
              <div className="space-y-1">
                <div className="text-muted-foreground text-xs font-medium">
                  Stream
                </div>
                <RadioFieldPreview
                  field="streamUrl"
                  radioName={watchedName || radio?.name || "Radio"}
                  value={watchedStreamUrl}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <DialogFooter className="mx-0 mb-0 rounded-none bg-transparent px-0 pt-4 pb-0">
        <Button onClick={onCancel} size="sm" type="button" variant="outline">
          Cancel
        </Button>
        <Button disabled={form.formState.isSubmitting} size="sm" type="submit">
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}
