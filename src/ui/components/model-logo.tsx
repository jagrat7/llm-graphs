import { cn } from "#/ui/lib/utils"

const logoClasses = new Map<string, string>()

function logoClassFromUrlHash(url: string) {
  let name = logoClasses.get(url)
  if (name === undefined) {
    let hash = 5381
    for (let index = 0; index < url.length; index++) {
      hash = Math.imul(hash, 33) ^ url.charCodeAt(index)
    }
    name = `model-logo-${(hash >>> 0).toString(36)}`
    logoClasses.set(url, name)
  }
  return name
}

/**
 * A vendor's logo in its vendor's colour, as the chart draws it, so a selector keys the plot.
 * The logos are one-colour shapes, so the SVG is a mask over that colour; it is only ever an
 * image source, never markup in the page. A vendor without a real logo falls back to the chart's
 * own dot.
 */
export function ModelLogo({
  logoUrl,
  color,
  className,
}: {
  logoUrl: string | null
  color: string
  className?: string
}) {
  if (!logoUrl) {
    return (
      <span
        aria-hidden="true"
        style={{ backgroundColor: color }}
        className={cn("inline-block size-2 shrink-0 rounded-full", className)}
      />
    )
  }

  const name = logoClassFromUrlHash(logoUrl)

  return (
    <>
      <style href={name} precedence="model-logo">{`.${name}{--logo:url("${logoUrl}")}`}</style>
      <span
        aria-hidden="true"
        style={{ backgroundColor: color }}
        className={cn(
          name,
          "inline-block size-4 shrink-0 [mask-image:var(--logo)] [mask-position:center] [mask-repeat:no-repeat] [mask-size:contain]",
          className,
        )}
      />
    </>
  )
}
