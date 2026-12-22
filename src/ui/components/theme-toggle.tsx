import { RiMoonLine, RiSunLine } from "@remixicon/react"

import { Button } from "#/ui/components/ui/button"
import { THEME_TOGGLE_KEY, toggleTheme, useTheme } from "#/ui/lib/theme"

export default function ThemeToggle() {
  const theme = useTheme()
  const Icon = theme === "dark" ? RiMoonLine : RiSunLine

  return (
    <Button
      variant="ghost"
      size="icon-lg"
      onClick={toggleTheme}
      aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
      aria-keyshortcuts={THEME_TOGGLE_KEY}
      className="text-muted-foreground hover:text-foreground max-sm:hidden"
    >
      <Icon aria-hidden="true" />
    </Button>
  )
}
