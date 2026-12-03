import { ShowMore, ShowMoreRest } from "#/ui/components/show-more"

import { Row, Rows, type DemoMeta } from "../demo"

export const meta: DemoMeta = {
  title: "Show more",
  components: [],
  custom: { file: "src/ui/components/show-more.tsx", exports: "ShowMore, ShowMoreRest" },
}

function tiles(from: number, to: number) {
  return Array.from({ length: to - from }, (_, index) => (
    <button
      key={from + index}
      type="button"
      aria-label={`Tile ${from + index + 1}`}
      className="bg-muted border-border focus-visible:ring-ring/30 h-20 w-28 rounded-md border outline-none focus-visible:ring-2"
    />
  ))
}

function Tiles({ count, later = 0 }: { count: number; later?: number }) {
  return (
    <div className="flex flex-wrap gap-3">
      {tiles(0, count)}
      <ShowMoreRest>{tiles(count, count + later)}</ShowMoreRest>
    </div>
  )
}

export default function ShowMoreDemo() {
  return (
    <Rows>
      <Row label="clipped" className="block max-w-lg">
        <ShowMore className="max-h-48">
          <Tiles count={9} later={9} />
        </ShowMore>
      </Row>
      <Row label="fits" className="block max-w-lg">
        <ShowMore className="max-h-48">
          <Tiles count={4} />
        </ShowMore>
      </Row>
    </Rows>
  )
}
