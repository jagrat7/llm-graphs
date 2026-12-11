import { RiChatQuoteLine, RiFireLine, RiLineChartLine } from "@remixicon/react"
import { Link } from "@tanstack/react-router"

import { buttonVariants } from "#/ui/components/ui/button"
import { APP_NAME } from "#/ui/lib/app-meta"
import { useLastGraph } from "#/ui/lib/last-graph"
import { PAGE_COLUMN_CLASS } from "#/ui/lib/layout-styles"
import { cn } from "#/ui/lib/utils"

import { TokenWordmark } from "./brand-marks"
import SettingsMenu from "./settings-menu"
import ThemeToggle from "./theme-toggle"

const NAV_LINK_CLASS = cn(
  buttonVariants({ variant: "ghost", size: "sm" }),
  "text-muted-foreground data-[status=active]:bg-foreground/10 data-[status=active]:text-foreground gap-1.5",
)

export default function AppHeader() {
  const lastGraph = useLastGraph()

  return (
    <header className="border-border/60 bg-background/85 h-header sticky top-0 z-40 border-b backdrop-blur-md">
      <div
        className={cn(
          PAGE_COLUMN_CLASS,
          "grid h-full grid-cols-[1fr_auto_1fr] items-center gap-1 sm:gap-2",
        )}
      >
        <Link
          to="/"
          search={{ x: "cost", y: "score" }}
          aria-label={`${APP_NAME} home`}
          className="text-foreground min-h-control-lg -ml-1 flex items-center justify-self-start rounded-md px-1"
        >
          <TokenWordmark />
        </Link>

        <nav aria-label="Pages" className="flex items-center gap-1">
          {/* Back to the chart the reader left. Picks a graph lacks would leave it empty, so it
              falls back to that graph's defaults the way a category chip does. */}
          <Link
            to="/"
            search={lastGraph}
            state={{ graphShortcut: true }}
            activeOptions={{ exact: true, includeSearch: false }}
            className={NAV_LINK_CLASS}
          >
            <RiLineChartLine aria-hidden="true" />
            <span className="max-sm:sr-only">Graphs</span>
          </Link>
          <Link to="/examples" className={NAV_LINK_CLASS}>
            <RiChatQuoteLine aria-hidden="true" />
            <span className="max-sm:sr-only">Examples</span>
          </Link>
          <Link to="/usage" className={NAV_LINK_CLASS}>
            <RiFireLine aria-hidden="true" />
            <span className="max-sm:sr-only">Usage</span>
          </Link>
        </nav>

        <div className="flex items-center gap-1 justify-self-end">
          <SettingsMenu />
          <ThemeToggle />
        </div>
      </div>
    </header>
  )
}
