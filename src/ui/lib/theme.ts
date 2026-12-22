import { useSyncExternalStore } from "react"
import { flushSync } from "react-dom"

import { THEME_STORAGE_KEY } from "#/packages/contracts"

/**
 * Two themes, no third mode: an absent stored value *is* "system". That keeps
 * the control a toggle rather than a menu — the system preference is the
 * starting point, and the first toggle is the user opting out of it.
 */
export type Theme = "light" | "dark"

/** Bare letter, so it stays out of the way of every browser and OS shortcut. */
export const THEME_TOGGLE_KEY = "d"

const listeners = new Set<() => void>()

export function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

/** `null` means the user has never chosen, so the system preference still wins. */
export function storedTheme(): Theme | null {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    return stored === "light" || stored === "dark" ? stored : null
  } catch {
    return null
  }
}

export function storeTheme(theme: Theme) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Private browsing denies writes; the theme still applies for this session.
  }
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement

  root.classList.remove("light", "dark")
  root.classList.add(theme)
  root.style.colorScheme = theme
  for (const notify of listeners) notify()
}

/**
 * The view transition animates the root snapshot, so the theme swap has to be
 * flushed synchronously inside the callback — see `toggleTheme`. Browsers
 * without the API, and readers who asked for less motion, just get the swap.
 */
export function withThemeTransition(swap: () => void) {
  if (
    typeof document.startViewTransition !== "function" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    swap()
    return
  }

  document.startViewTransition(swap)
}

/** The inline script in `__root.tsx` resolved it onto the document, which stays the one record. */
function currentTheme(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light"
}

export function toggleTheme() {
  const next: Theme = currentTheme() === "dark" ? "light" : "dark"

  // The browser snapshots the DOM the moment this callback returns, so every control showing
  // the theme has to change in the same frame as the palette.
  withThemeTransition(() => flushSync(() => applyTheme(next)))
  storeTheme(next)
}

function followSystem() {
  if (storedTheme() == null) applyTheme(systemTheme())
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
}

function toggleOnKey(event: KeyboardEvent) {
  if (event.key.toLowerCase() !== THEME_TOGGLE_KEY) return
  if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return

  event.preventDefault()
  toggleTheme()
}

/** However many controls show the theme, the page listens for the system and the key once. */
function subscribe(notify: () => void) {
  if (listeners.size === 0) {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", followSystem)
    window.addEventListener("keydown", toggleOnKey)
  }
  listeners.add(notify)

  return () => {
    listeners.delete(notify)
    if (listeners.size > 0) return
    window.matchMedia("(prefers-color-scheme: dark)").removeEventListener("change", followSystem)
    window.removeEventListener("keydown", toggleOnKey)
  }
}

/** The theme on screen; the server can't know it, so its HTML says light. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, currentTheme, () => "light")
}
