import { Link } from "@tanstack/react-router"

import { PageLinks } from "#/ui/components/page-links"
import { buttonVariants } from "#/ui/components/ui/button"
import { APP_NAME } from "#/ui/lib/app-meta"
import { PAGE_COLUMN_CLASS } from "#/ui/lib/layout-styles"
import { cn } from "#/ui/lib/utils"

import { TokenWordmark } from "./brand-marks"
import PhoneMenu from "./phone-menu"
import SettingsMenu from "./settings-menu"
import ThemeToggle from "./theme-toggle"

const NAV_LINK_CLASS = cn(
  buttonVariants({ variant: "ghost", size: "sm" }),
  "text-muted-foreground data-[status=active]:bg-foreground/10 data-[status=active]:text-foreground gap-1.5",
)

export default function AppHeader() {
  return (
    <header className="border-border/60 bg-background/85 h-header sticky top-0 z-40 border-b backdrop-blur-md">
      <div className={cn(PAGE_COLUMN_CLASS, "flex h-full items-center gap-1 sm:gap-2")}>
        <Link
          to="/"
          search={{ x: "cost", y: "score" }}
          aria-label={`${APP_NAME} home`}
          className="text-foreground min-h-control-lg -ml-1 flex items-center rounded-md px-1 max-[20rem]:min-w-0 max-[20rem]:overflow-hidden"
        >
          <TokenWordmark />
        </Link>

        <nav aria-label="Pages" className="ml-2 flex items-center gap-1 max-sm:hidden">
          <PageLinks className={NAV_LINK_CLASS} />
        </nav>

        <div className="ml-auto flex items-center gap-1">
          <SettingsMenu />
          <ThemeToggle />
          <PhoneMenu />
        </div>
      </div>
    </header>
  )
}
