import { useEffect, useState } from "react";
import type { ReactNode } from "react";

type ClientOnlyProps = {
  children: ReactNode;
  fallback?: ReactNode;
};

/**
 * Renders children only on the client side after hydration.
 * Useful for components that use hooks incompatible with SSR
 * (like useSyncExternalStore without getServerSnapshot).
 */
export function ClientOnly({ children, fallback = null }: ClientOnlyProps) {
  const [mounted, setMounted] = useState(false);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the server's markup, which React has to find as it is before it draws anything else
  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return fallback;
  }

  return children;
}
