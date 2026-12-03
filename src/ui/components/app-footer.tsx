import { RiGithubFill } from "@remixicon/react"

import { buttonVariants } from "#/ui/components/ui/button"
import { REPO_URL } from "#/ui/lib/app-meta"
import { PAGE_COLUMN_CLASS } from "#/ui/lib/layout-styles"
import { cn } from "#/ui/lib/utils"

import { DataAge } from "./data-age"
import SourcesDialog from "./sources-dialog"
import ThemeToggle from "./theme-toggle"

const FOOTER_ICON_CLASS = cn(
  buttonVariants({ variant: "ghost", size: "icon-lg" }),
  "text-muted-foreground",
)

/** Everything about the site rather than the page: the data's age, its sources, and the theme. */
export default function AppFooter() {
  return (
    <footer className="border-border/60 h-footer mt-auto border-t">
      <div className={cn(PAGE_COLUMN_CLASS, "flex h-full items-center gap-1")}>
        <DataAge />
        <div className="ml-auto flex items-center gap-1">
          <SourcesDialog />
          <a
            href="/llms.txt"
            className={cn(
              buttonVariants({ variant: "ghost", size: "sm" }),
              "text-muted-foreground font-mono max-sm:hidden",
            )}
          >
            llms.txt
          </a>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            aria-label="Source on GitHub"
            className={FOOTER_ICON_CLASS}
          >
            <RiGithubFill aria-hidden="true" />
          </a>
          <ThemeToggle />
        </div>
      </div>
    </footer>
  )
}
