import { RiFileTextLine, RiGithubFill } from "@remixicon/react"

import { buttonVariants } from "#/ui/components/ui/button"
import { Separator } from "#/ui/components/ui/separator"
import { REPO_URL } from "#/ui/lib/app-meta"
import {
  FOOTER_LINK_CLASS,
  FOOTER_LINK_LABEL_CLASS,
  PAGE_COLUMN_CLASS,
} from "#/ui/lib/layout-styles"
import { cn } from "#/ui/lib/utils"

import { DataAge } from "./data-age"
import SourcesDialog from "./sources-dialog"
import ThemeToggle from "./theme-toggle"

const FOOTER_LINK = cn(buttonVariants({ variant: "ghost", size: "sm" }), FOOTER_LINK_CLASS)

/**
 * Everything about the site rather than the page. It mirrors the app bar: where to read more
 * on the left, as the bar has its pages, and the site's state on the right, the data's age and
 * the theme, as the bar has its settings.
 */
export default function AppFooter() {
  return (
    <footer className="border-border/60 bg-muted/40 h-footer mt-auto border-t">
      <div className={cn(PAGE_COLUMN_CLASS, "flex h-full items-center gap-1 sm:gap-2")}>
        <nav aria-label="About" className="-ml-2 flex items-center gap-1">
          <SourcesDialog />
          <a href="/llms.txt" className={cn(FOOTER_LINK, "max-sm:hidden")}>
            <RiFileTextLine aria-hidden="true" />
            llms.txt
          </a>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            aria-label="Source on GitHub"
            className={FOOTER_LINK}
          >
            <RiGithubFill aria-hidden="true" />
            <span className={FOOTER_LINK_LABEL_CLASS}>GitHub</span>
          </a>
        </nav>

        <div className="ml-auto flex items-center gap-1">
          <DataAge />
          <Separator
            orientation="vertical"
            className="mx-1 h-4 data-[orientation=vertical]:self-center"
          />
          <ThemeToggle />
        </div>
      </div>
    </footer>
  )
}
