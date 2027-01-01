import { captureError } from "@avoid.quest/error";
import { Button, cn } from "@avoid.quest/ui";
import { TriangleAlertIcon } from "lucide-react";
import { Component, lazy, useId } from "react";
import type {
  ComponentProps,
  ElementType,
  ErrorInfo,
  LazyExoticComponent,
  ReactNode,
} from "react";
import { createPortal } from "react-dom";

/** A lazy chunk that could not load: offline, or replaced by a deploy. */
// @effect-diagnostics-next-line extendsNativeError:off -- React lazy-import Error subclass caught by React ErrorBoundary
class LazyLoadError extends Error {
  /** Lets the next render import the chunk again. */
  readonly reset: () => void;
  /** A retry failed too, so only a reload is likely to help. */
  readonly retried: boolean;
  /** React rethrows a cached rejection on every mount; report it once. */
  reported = false;

  constructor(cause: unknown, reset: () => void, retried: boolean) {
    super("A lazy chunk failed to load", { cause });
    this.name = "LazyLoadError";
    this.reset = reset;
    this.retried = retried;
  }
}

/**
 * `React.lazy` caches a rejected import, so a retry needs a fresh lazy type.
 * The fresh one is created only when `LazyBoundary` retries: React re-renders
 * once after an error, and swapping earlier would import again on its own.
 *
 * Some browsers keep a failed module fetch in their module map, so importing
 * the same URL again fails at once (HTML allowed refetching only in 2026, and
 * Safari still lags). After a failed retry, the fallback points to Reload.
 */
export function lazyWithRetry<T extends Exclude<ElementType, string>>(
  load: () => Promise<{ default: T }>
) {
  let failures = 0;
  const create = (): LazyExoticComponent<T> => {
    const instance: LazyExoticComponent<T> = lazy(async () => {
      try {
        const module = await load();
        failures = 0;
        return module;
      } catch (error) {
        failures += 1;
        throw new LazyLoadError(
          error,
          () => {
            if (current === instance) {
              current = create();
            }
          },
          failures > 1
        );
      }
    });
    return instance;
  };
  let current = create();

  return function RetryableLazy(props: ComponentProps<T>) {
    const Lazy = current;
    return <Lazy {...props} />;
  };
}

type LoadFailedVariant = "icon" | "inline" | "panel";

type LoadFailedProps = {
  /** What failed, in a sentence: "Couldn't load {label}." */
  label: string;
  onRetry: () => void;
  /** A retry failed too; the message points to Reload instead. */
  retried?: boolean;
  variant?: LoadFailedVariant;
  className?: string;
};

// oxlint-disable-next-line shadcn/no-restyle -- kit: a small Button keeps 10 px at its ends; these two stand in one line with a sentence. Tighter ends would replace this.
const TIGHT = "px-2";

// A reload stops playback, so it is only ever the listener's choice.
const reload = () => window.location.reload();

function LoadFailed({
  label,
  onRetry,
  retried = false,
  variant = "panel",
  className,
}: LoadFailedProps) {
  const popoverId = useId();
  const message = retried
    ? `Couldn't load ${label}, even after retrying.`
    : `Couldn't load ${label}.`;
  const hint = retried
    ? "Reload to try again. Reloading stops playback."
    : "Check your connection, then retry. Reloading stops playback.";

  if (variant === "icon") {
    // A native popover opens centred in the top layer with no positioning
    // library. The portal keeps icon-button styles from the header off its
    // actions, and `m-auto` restores the centring that preflight resets.
    return (
      <>
        <span className="sr-only" role="alert">
          {message}
        </span>
        <Button
          aria-label={`${message} Show options`}
          popoverTarget={popoverId}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <TriangleAlertIcon className="size-3.5" />
        </Button>
        {createPortal(
          <div
            className="bg-popover text-popover-foreground m-auto w-64 rounded-md border p-3 text-sm shadow-md"
            id={popoverId}
            popover="auto"
          >
            <p className="mb-1 font-medium">{message}</p>
            <p className="text-muted-foreground mb-3 text-xs">{hint}</p>
            <div className="flex justify-end gap-2">
              <Button onClick={reload} size="sm" type="button" variant="ghost">
                Reload
              </Button>
              <Button onClick={onRetry} size="sm" type="button">
                Retry
              </Button>
            </div>
          </div>,
          document.body
        )}
      </>
    );
  }

  if (variant === "inline") {
    return (
      <div
        className={cn(
          "text-muted-foreground flex h-7 min-w-0 items-center gap-1 text-xs",
          className
        )}
      >
        <p className="min-w-0 truncate" role="alert">
          {message}
        </p>
        <Button
          className={TIGHT}
          onClick={onRetry}
          size="sm"
          type="button"
          variant="ghost"
        >
          Retry
        </Button>
        <Button
          className={TIGHT}
          onClick={reload}
          size="sm"
          type="button"
          variant="ghost"
        >
          Reload
        </Button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex min-h-48 flex-col items-center justify-center gap-3 p-4 text-center text-sm",
        className
      )}
    >
      <div className="space-y-1">
        <p className="font-medium" role="alert">
          {message}
        </p>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
      <div className="flex gap-2">
        <Button onClick={reload} size="sm" type="button" variant="outline">
          Reload
        </Button>
        <Button onClick={onRetry} size="sm" type="button">
          Retry
        </Button>
      </div>
    </div>
  );
}

type LazyBoundaryProps = {
  children: ReactNode;
  label: string;
  variant?: LoadFailedVariant;
  className?: string;
  /** Places the failure where the content would have been, e.g. a dialog. */
  renderFrame?: (failed: ReactNode) => ReactNode;
};

/**
 * Contains a failed `lazyWithRetry` import to the feature that needed it.
 * Other errors keep propagating to the boundary they reached before.
 */
export class LazyBoundary extends Component<
  LazyBoundaryProps,
  { error: unknown }
> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override componentDidCatch(error: unknown, _info: ErrorInfo) {
    if (error instanceof LazyLoadError && !error.reported) {
      error.reported = true;
      captureError(error, {
        // Only what a browser says of a file of Radio's own that it can't load.
        keepsWords: true,
        operation: "lazy-load",
        surface: "ui",
        tags: { feature: this.props.label },
      });
    }
  }

  retry = () => {
    const { error } = this.state;
    if (error instanceof LazyLoadError) {
      error.reset();
    }
    this.setState({ error: null });
  };

  override render() {
    const { error } = this.state;
    if (error === null) {
      return this.props.children;
    }
    if (!(error instanceof LazyLoadError)) {
      // oxlint-disable-next-line typescript/only-throw-error -- The next boundary gets it as it was thrown, whatever it is.
      throw error;
    }
    const { className, label, renderFrame, variant } = this.props;
    const failed = (
      <LoadFailed
        className={className}
        label={label}
        onRetry={this.retry}
        retried={error.retried}
        variant={variant}
      />
    );
    return renderFrame ? renderFrame(failed) : failed;
  }
}
