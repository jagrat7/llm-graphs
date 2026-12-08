import type { QueryClient } from "@tanstack/react-query"

import { TanStackDevtools } from "@tanstack/react-devtools"
import {
  HeadContent,
  Scripts,
  createRootRouteWithContext,
  useRouterState,
} from "@tanstack/react-router"
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools"

import AppFooter from "#/ui/components/app-footer"
import AppHeader from "#/ui/components/app-header"
import { VariantBar } from "#/ui/dev/variants"
import { TooltipProvider } from "#/ui/components/ui/tooltip"
import { APP_DESCRIPTION, APP_NAME } from "#/ui/lib/app-meta"
import { PhoneContext, readPhone } from "#/ui/lib/device"
import { DEFAULT_SETTINGS, readSettings, SavedSettingsContext } from "#/ui/lib/settings"
import { providersInfoQueryOptions } from "#/ui/lib/use-providers-info"
import { THEME_STORAGE_KEY } from "#/packages/contracts"

import TanStackQueryDevtools from "../components/integrations/tanstack-query/devtools"
import instrumentSansLatin from "@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2?url"
import martianMonoLatin from "@fontsource-variable/martian-mono/files/martian-mono-latin-wght-normal.woff2?url"

import appCss from "../styles.css?url"

interface MyRouterContext {
  queryClient: QueryClient
}

// Runs before paint, so it cannot import from `#/ui/lib/theme` — keep the two in
// step: no stored value means the system preference decides.
const THEME_INIT_SCRIPT = `(function(){try{var stored=window.localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});var resolved=stored==='light'||stored==='dark'?stored:(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');var root=document.documentElement;root.classList.remove('light','dark');root.classList.add(resolved);root.style.colorScheme=resolved}catch(e){}})()`

// Watchtower (self-hosted Umami) page views, only in builds given a website ID. Counts paths
// alone, since the chart's controls live in the query.
const WATCHTOWER_ID = import.meta.env.VITE_WATCHTOWER_WEBSITE_ID
const WATCHTOWER_SCRIPT_URL =
  import.meta.env.VITE_WATCHTOWER_SCRIPT_URL || "https://watchtower.jr7.dev/script.js"

export const Route = createRootRouteWithContext<MyRouterContext>()({
  // Settings come from the request's cookie, so the server renders with this reader's own.
  beforeLoad: async ({ context }) => {
    const [savedSettings] = await Promise.all([
      readSettings(),
      context.queryClient.ensureQueryData(providersInfoQueryOptions),
    ])

    return { savedSettings, phone: readPhone() }
  },
  head: () => ({
    meta: [
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1",
      },
      {
        title: `${APP_NAME} — ${APP_DESCRIPTION}`,
      },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      // The two faces the first paint needs; the other subsets and styles load on demand.
      {
        rel: "preload",
        href: instrumentSansLatin,
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      {
        rel: "preload",
        href: martianMonoLatin,
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      { rel: "icon", href: "/favicon.ico", sizes: "16x16 32x32 48x48 64x64" },
      { rel: "icon", href: "/favicon-96.png", type: "image/png", sizes: "96x96" },
      { rel: "apple-touch-icon", href: "/logo192.png" },
      { rel: "manifest", href: "/manifest.json" },
    ],
    scripts: WATCHTOWER_ID
      ? [
          {
            src: WATCHTOWER_SCRIPT_URL,
            defer: true,
            "data-website-id": WATCHTOWER_ID,
            "data-exclude-search": "true",
          },
        ]
      : [],
  }),
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  // Absent when the root's beforeLoad never ran, as on an error page; the defaults stand then.
  const savedSettings = Route.useRouteContext({ select: (context) => context.savedSettings })
  const phone = Route.useRouteContext({ select: (context) => context.phone }) ?? false
  // The design page (dev only) is a page of its own, with its own header and theme toggle.
  const designPage = useRouterState({
    select: (state) =>
      import.meta.env.DEV && state.matches.some((match) => match.routeId === "/design"),
  })

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <HeadContent />
      </head>
      <body className="font-sans antialiased">
        <SavedSettingsContext value={savedSettings ?? DEFAULT_SETTINGS}>
          <PhoneContext value={phone}>
            <TooltipProvider>
              {/* A column, so the footer sits at the bottom of a page shorter than the screen. */}
              <div className="flex min-h-svh flex-col">
                {designPage ? null : <AppHeader />}
                {children}
                {designPage ? null : <AppFooter />}
              </div>
            </TooltipProvider>
          </PhoneContext>
        </SavedSettingsContext>
        <TanStackDevtools
          config={{
            hideUntilHover: true,
            // Off the corner, where it would sit over the footer's controls.
            position: "middle-right",
          }}
          plugins={[
            {
              name: "Tanstack Router",
              render: <TanStackRouterDevtoolsPanel />,
            },
            TanStackQueryDevtools,
          ]}
        />
        {import.meta.env.DEV ? <VariantBar /> : null}
        <Scripts />
      </body>
    </html>
  )
}
