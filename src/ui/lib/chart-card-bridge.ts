type Spot = { x: number; y: number }

/** Room around the card the pointer may stray into without losing it. */
const CARD_SLACK = 6

function inRect(rect: DOMRect, { x, y }: Spot, slack = 0) {
  return (
    x >= rect.left - slack &&
    x <= rect.right + slack &&
    y >= rect.top - slack &&
    y <= rect.bottom + slack
  )
}

function inTriangle(p: Spot, a: Spot, b: Spot, c: Spot) {
  const side = (from: Spot, to: Spot) =>
    (to.x - from.x) * (p.y - from.y) - (to.y - from.y) * (p.x - from.x)
  const ab = side(a, b)
  const bc = side(b, c)
  const ca = side(c, a)

  return (ab >= 0 && bc >= 0 && ca >= 0) || (ab <= 0 && bc <= 0 && ca <= 0)
}

/** The card and the triangle from the point to the card's facing edge: the path a reader takes. */
function onPathToCard(spot: Spot, from: Spot, card: DOMRect) {
  if (inRect(card, spot, CARD_SLACK)) return true
  const { left, right, top, bottom } = card
  const [first, second] =
    from.x <= left
      ? [
          { x: left, y: top },
          { x: left, y: bottom },
        ]
      : from.x >= right
        ? [
            { x: right, y: top },
            { x: right, y: bottom },
          ]
        : from.y <= top
          ? [
              { x: left, y: top },
              { x: right, y: top },
            ]
          : [
              { x: left, y: bottom },
              { x: right, y: bottom },
            ]

  return inTriangle(spot, from, first, second)
}

function isPinned(card: HTMLElement) {
  return card.closest<HTMLElement>("[data-sticky]")?.dataset.sticky === "true"
}

function offersLink(card: HTMLElement) {
  return card.querySelector("a[href]") != null
}

/**
 * Lets a mouse reach a link in a 2D chart's hover card. The chart hides an unpinned card the
 * moment the pointer leaves its point and lets only a pinned one take the pointer, so moves
 * along the path from the point to the card are kept from the chart, and arriving on the card
 * pins it as a click on the point would. A card pinned this way unpins once the pointer leaves
 * it. Cards without a link behave as the chart draws them.
 */
export function createCardBridge() {
  let card: HTMLElement | null = null
  let plot: HTMLElement | null = null
  let from: (Spot & { target: EventTarget }) | null = null
  let pinnedByHover = false
  const synthetic = new WeakSet<Event>()

  const holding = (spot: Spot) =>
    card != null &&
    from != null &&
    !isPinned(card) &&
    offersLink(card) &&
    onPathToCard(spot, from, card.getBoundingClientRect())

  function send(event: Event) {
    synthetic.add(event)
    from?.target.dispatchEvent(event)
  }

  function keepFromChart(event: PointerEvent | MouseEvent) {
    if (synthetic.has(event)) return
    if (event instanceof PointerEvent && event.pointerType !== "mouse") return
    const spot = { x: event.clientX, y: event.clientY }

    if (holding(spot)) {
      event.stopPropagation()
      return
    }
    if (event.type === "pointermove" && event.target != null)
      from = { ...spot, target: event.target }
  }

  function follow(event: PointerEvent) {
    if (synthetic.has(event) || event.pointerType !== "mouse" || card == null || from == null) {
      return
    }
    const spot = { x: event.clientX, y: event.clientY }
    const rect = card.getBoundingClientRect()

    if (isPinned(card)) {
      if (pinnedByHover && !onPathToCard(spot, from, rect)) {
        pinnedByHover = false
        send(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
      }
      return
    }
    if (!offersLink(card)) return

    if (inRect(rect, spot)) {
      pinnedByHover = true
      send(new MouseEvent("click", { clientX: from.x, clientY: from.y, bubbles: true }))
    } else if (
      plot != null &&
      !(event.target instanceof Node && plot.contains(event.target)) &&
      !onPathToCard(spot, from, rect)
    ) {
      send(new PointerEvent("pointermove", { ...spot, pointerType: "mouse", bubbles: true }))
    }
  }

  return {
    attachCard: (element: HTMLDivElement) => {
      card = element

      return () => {
        if (card === element) card = null
      }
    },
    attachPlot: (element: HTMLDivElement) => {
      plot = element
      const doc = element.ownerDocument
      element.addEventListener("pointermove", keepFromChart, true)
      element.addEventListener("mouseleave", keepFromChart, true)
      doc.addEventListener("pointermove", follow, true)

      return () => {
        element.removeEventListener("pointermove", keepFromChart, true)
        element.removeEventListener("mouseleave", keepFromChart, true)
        doc.removeEventListener("pointermove", follow, true)
        if (plot === element) plot = null
      }
    },
  }
}
