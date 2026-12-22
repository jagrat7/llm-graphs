import { RiChatQuoteLine, RiFireLine, RiLineChartLine } from "@remixicon/react"
import { Link, useRouterState } from "@tanstack/react-router"

import { useLastGraph } from "#/ui/lib/last-graph"

const PAGES = [
  { to: "/", label: "Graphs", icon: RiLineChartLine },
  { to: "/examples", label: "Examples", icon: RiChatQuoteLine },
  { to: "/usage", label: "Usage", icon: RiFireLine },
] as const

/** The open page's name and icon, or nothing on a page the links don't list, such as a 404. */
export function useOpenPage() {
  return useRouterState({
    select: (state) => PAGES.find((page) => page.to === state.location.pathname),
  })
}

/** The site's pages, as the app bar and the phone menu both list them. */
export function PageLinks({
  className,
  onNavigate,
}: {
  className: string
  onNavigate?: () => void
}) {
  const lastGraph = useLastGraph()

  return PAGES.map(({ to, label, icon: Icon }) => {
    const content = (
      <>
        <Icon aria-hidden="true" />
        {label}
      </>
    )

    // Back to the chart the reader left. Picks a graph lacks would leave it empty, so it
    // falls back to that graph's defaults the way a category chip does.
    return to === "/" ? (
      <Link
        key={to}
        to={to}
        search={lastGraph}
        state={{ graphShortcut: true }}
        activeOptions={{ exact: true, includeSearch: false }}
        onClick={onNavigate}
        className={className}
      >
        {content}
      </Link>
    ) : (
      <Link key={to} to={to} onClick={onNavigate} className={className}>
        {content}
      </Link>
    )
  })
}
