import { RiFileTextLine, RiGithubFill } from "@remixicon/react"

import { buttonVariants } from "#/ui/components/ui/button"
import { REPO_URL } from "#/ui/lib/app-meta"
import { FOOTER_LINK_CLASS, PAGE_COLUMN_CLASS } from "#/ui/lib/layout-styles"
import { cn } from "#/ui/lib/utils"

import { DataAge } from "./data-age"
import FeedbackDialog from "./feedback-dialog"
import SourcesDialog from "./sources-dialog"

const FOOTER_LINK = cn(
  buttonVariants({ variant: "ghost", size: "sm" }),
  FOOTER_LINK_CLASS,
  "max-sm:hidden",
)

/**
 * Everything about the site rather than the page. It mirrors the app bar: where to read more
 * on the left, as the bar has its pages, and the data's age on the right, as the bar has its
 * settings. A gap above, dimmer links and a row of axis ticks along its top edge set it off from
 * the page, so it reads as the foot of a graph pad rather than another bar. A phone keeps the
 * credits and the data's age here; its menu has the rest.
 */
export default function AppFooter() {
  return (
    <footer className="mt-auto pt-8">
      <div className="footer-ruler">
        <div
          className={cn(
            PAGE_COLUMN_CLASS,
            "h-footer flex items-center gap-1 sm:gap-2 max-[18rem]:h-auto max-[18rem]:flex-wrap",
          )}
        >
          <nav aria-label="About" className="-ml-2 flex items-center gap-1">
            <SourcesDialog />
            <a href="/llms.txt" className={FOOTER_LINK}>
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
              GitHub
            </a>
            <FeedbackDialog />
          </nav>

          <div className="ml-auto flex items-center gap-1">
            <DataAge />
          </div>
        </div>
      </div>
    </footer>
  )
}
