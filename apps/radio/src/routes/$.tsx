import { createFileRoute } from "@tanstack/react-router";

import { NotFoundView } from "@/components/root/root-error-view";

/**
 * Every address that doesn't exist. As a route it has the root's loader set up the app,
 * which the menu waits for; the build makes it 404.html (vite.config.ts).
 */
export const Route = createFileRoute("/$")({ component: NotFoundView });
