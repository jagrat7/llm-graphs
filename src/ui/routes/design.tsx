// TanStack Router, file-based: src/ui/routes/design.tsx.
//
// The design page: every token and component. Dev only: a build drops the page and its demos
// (the import is behind `import.meta.env.DEV`), and the route answers 404.

import { createFileRoute, notFound } from "@tanstack/react-router"
import { Suspense, lazy } from "react"

import { useMarkRouteHydrated } from "#/ui/lib/route-hydration"

const DesignPage = import.meta.env.DEV ? lazy(() => import("#/ui/design")) : null

export const Route = createFileRoute("/design")({
  loader: () => {
    if (!import.meta.env.DEV) throw notFound()
  },
  component: Design,
})

function Design() {
  useMarkRouteHydrated()
  if (!DesignPage) return null
  return (
    <Suspense>
      <DesignPage />
    </Suspense>
  )
}
