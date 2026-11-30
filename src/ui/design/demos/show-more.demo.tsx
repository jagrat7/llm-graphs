import { ShowMore } from "#/ui/components/show-more"

import { Row, Rows, type DemoMeta } from "../demo"

export const meta: DemoMeta = {
  title: "Show more",
  components: [],
  custom: { file: "src/ui/components/show-more.tsx", exports: "ShowMore" },
}

function Tiles({ count }: { count: number }) {
  return (
    <div className="flex flex-wrap gap-3">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="bg-muted border-border h-20 w-28 rounded-md border" />
      ))}
    </div>
  )
}

export default function ShowMoreDemo() {
  return (
    <Rows>
      <Row label="clipped" className="block max-w-lg">
        <ShowMore className="max-h-48">
          <Tiles count={18} />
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
