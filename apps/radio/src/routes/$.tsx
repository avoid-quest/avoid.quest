import { createFileRoute } from "@tanstack/react-router";

import { NotFoundView } from "@/components/root/root-error-view";

export const Route = createFileRoute("/$")({ component: NotFoundView });
