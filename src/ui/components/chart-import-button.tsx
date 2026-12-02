import { RiDownload2Line, RiGithubFill } from "@remixicon/react"

import { Button, buttonVariants } from "#/ui/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/ui/components/ui/dialog"
import { REPO_URL } from "#/ui/lib/app-meta"
import { CHART_TOOLBAR_BUTTON_CLASS } from "#/ui/lib/layout-styles"
import { cn } from "#/ui/lib/utils"

/** Where people ask for importing; a prefilled issue, so asking takes one click. */
const IMPORT_FEATURE_REQUEST_URL = `${REPO_URL}/issues/new?title=Import%20charts`

/** The chart's import button, beside Share. Importing isn't built yet, so it only says so. */
export function ChartImportButton({ className }: { className?: string }) {
  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button variant="ghost" size="sm" className={cn(CHART_TOOLBAR_BUTTON_CLASS, className)} />
        }
      >
        <RiDownload2Line aria-hidden="true" />
        Import
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col items-center gap-3 py-4 text-center">
          <p className="text-foreground text-lg font-medium">Soon™</p>
          <DialogDescription>Want this feature?</DialogDescription>
          <a
            href={IMPORT_FEATURE_REQUEST_URL}
            target="_blank"
            rel="noreferrer"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-1 gap-1.5")}
          >
            <RiGithubFill aria-hidden="true" />
            Spam me on GitHub
          </a>
        </div>
      </DialogContent>
    </Dialog>
  )
}
