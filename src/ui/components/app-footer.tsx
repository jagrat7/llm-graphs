import { RiFeedbackLine, RiFileTextLine, RiGithubFill } from "@remixicon/react"

import { buttonVariants } from "#/ui/components/ui/button"
import { FEEDBACK_URL, REPO_URL } from "#/ui/lib/app-meta"
import {
  FOOTER_LINK_CLASS,
  FOOTER_LINK_LABEL_CLASS,
  PAGE_COLUMN_CLASS,
} from "#/ui/lib/layout-styles"
import { cn } from "#/ui/lib/utils"

import { DataAge } from "./data-age"
import SourcesDialog from "./sources-dialog"

const FOOTER_LINK = cn(buttonVariants({ variant: "ghost", size: "sm" }), FOOTER_LINK_CLASS)

/**
 * Everything about the site rather than the page. It mirrors the app bar: where to read more
 * on the left, as the bar has its pages, and the data's age on the right, as the bar has its
 * settings. A gap above, dimmer links and a row of axis ticks along its top edge set it off from
 * the page, so it reads as the foot of a graph pad rather than another bar.
 */
export default function AppFooter() {
  return (
    <footer className="mt-auto pt-8">
      <div className="footer-ruler">
        <div className={cn(PAGE_COLUMN_CLASS, "h-footer flex items-center gap-1 sm:gap-2")}>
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
            <a
              href={FEEDBACK_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="Send feedback"
              className={FOOTER_LINK}
            >
              <RiFeedbackLine aria-hidden="true" />
              <span className={FOOTER_LINK_LABEL_CLASS}>Feedback</span>
            </a>
          </nav>

          <div className="ml-auto flex items-center gap-1">
            <DataAge />
          </div>
        </div>
      </div>
    </footer>
  )
}
