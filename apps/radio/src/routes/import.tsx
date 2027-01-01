import { createFileRoute } from "@tanstack/react-router";

import { ImportPage } from "@/components/import-page";

function Import() {
  return <ImportPage />;
}

export const Route = createFileRoute("/import")({
  component: Import,
  ssr: false,
});
