import {
  RiEqualizer2Line,
  RiFeedbackLine,
  RiGithubFill,
  RiInformationLine,
  RiMenuLine,
  RiMoonLine,
} from "@remixicon/react"
import { useRef, useState } from "react"

import { PageLinks, useOpenPage } from "#/ui/components/page-links"
import { Button } from "#/ui/components/ui/button"
import { Separator } from "#/ui/components/ui/separator"
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "#/ui/components/ui/sheet"
import { Switch } from "#/ui/components/ui/switch"
import { REPO_URL } from "#/ui/lib/app-meta"
import { feedbackDialog, settingsDialog, sourcesDialog } from "#/ui/lib/site-dialogs"
import { toggleTheme, useTheme } from "#/ui/lib/theme"

const ROW_CLASS =
  "hover:bg-muted data-[status=active]:bg-muted text-field flex min-h-control-lg w-full cursor-pointer items-center gap-3 rounded-md px-3 text-left font-medium [&>svg]:text-muted-foreground [&>svg]:size-4 [&>svg]:shrink-0"

/** Everything the app bar and the footer hold on a wider screen, behind one button on a phone. */
export default function PhoneMenu() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const theme = useTheme()
  const page = useOpenPage()
  const close = () => setOpen(false)

  function replaceWith(dialog: typeof settingsDialog) {
    close()
    // A dialog hands focus back to what had it before, and the tapped row goes with the menu.
    trigger.current?.focus()
    dialog.open(null)
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      {/* The page's name is part of the button, so a tap on it opens the menu too. On a phone
          zoomed in past the narrowest screen it is only read out, or it pushes the icon off. */}
      <SheetTrigger
        ref={trigger}
        render={
          <Button
            variant="ghost"
            size="lg"
            className="text-muted-foreground aria-expanded:text-foreground -me-2.5 gap-2.5 sm:hidden"
          />
        }
      >
        {page ? (
          <span className="flex items-center gap-1.5 max-[20rem]:sr-only">
            <page.icon aria-hidden="true" className="size-4" />
            {page.label}
          </span>
        ) : null}
        <span className="sr-only">menu</span>
        <RiMenuLine aria-hidden="true" className="text-foreground size-5" />
      </SheetTrigger>
      <SheetContent className="overflow-y-auto overscroll-contain px-2 pb-4">
        <SheetTitle className="sr-only">Menu</SheetTitle>
        {/* The app bar's height, so the close button lands where the menu button was. */}
        <div className="h-header shrink-0" />
        <nav aria-label="Pages">
          <PageLinks className={ROW_CLASS} onNavigate={close} />
        </nav>
        <Separator className="my-2" />
        <button type="button" className={ROW_CLASS} onClick={() => replaceWith(settingsDialog)}>
          <RiEqualizer2Line aria-hidden="true" />
          Settings
        </button>
        <label className={ROW_CLASS}>
          <RiMoonLine aria-hidden="true" />
          Dark theme
          <Switch className="ms-auto" checked={theme === "dark"} onCheckedChange={toggleTheme} />
        </label>
        <Separator className="my-2" />
        <button type="button" className={ROW_CLASS} onClick={() => replaceWith(sourcesDialog)}>
          <RiInformationLine aria-hidden="true" />
          Sources
        </button>
        <a
          href={REPO_URL}
          target="_blank"
          rel="noreferrer"
          aria-label="Source on GitHub"
          onClick={close}
          className={ROW_CLASS}
        >
          <RiGithubFill aria-hidden="true" />
          GitHub
        </a>
        <button type="button" className={ROW_CLASS} onClick={() => replaceWith(feedbackDialog)}>
          <RiFeedbackLine aria-hidden="true" />
          Feedback
        </button>
      </SheetContent>
    </Sheet>
  )
}
