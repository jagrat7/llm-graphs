import { HoverCard, HoverCardContent, HoverCardTrigger } from "#/ui/components/ui/hover-card"

import { Row, Rows, type DemoMeta } from "../demo"

export const meta: DemoMeta = { title: "Hover card", components: ["hover-card"] }

export default function HoverCardDemo() {
  return (
    <Rows>
      <Row label="hover">
        {(["bottom", "right"] as const).map((side) => (
          <HoverCard key={side}>
            <HoverCardTrigger href="#" className="text-control underline underline-offset-4">
              side={side}
            </HoverCardTrigger>
            <HoverCardContent side={side}>
              <p className="font-medium">Claude Opus 5.5</p>
              <p className="text-muted-foreground">5.72% of API tokens, last 7 days</p>
            </HoverCardContent>
          </HoverCard>
        ))}
      </Row>
    </Rows>
  )
}
