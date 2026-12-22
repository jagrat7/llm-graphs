/**
 * Checks that a phone can tell the plotted models apart in every view: names are drawn, stay
 * inside the plot and off each other (while the cube turns, too), a model held in the key always
 * gets its name, the cube goes idle after a swipe, a tap that just misses a point still opens its card on screen, and a finger
 * dragged up the cube scrolls the page.
 * Run it with `--phone`. Set the width with W and the models with MODELS (entry ids,
 * comma-separated); it reports how many of the plotted models got a name in each view.
 */
const WIDTH = Number(process.env.W ?? 390)
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
const MODELS = process.env.MODELS?.split(",")
const VIEWS = {
  scatter: "&view=scatter",
  quadrant: "&view=quadrant",
  bars: "&view=bars",
  "3d": "&z=context",
}

/** Every visible name's box against the plot's, how many collide, and how many runs there are. */
function readNames() {
  const frame = document.querySelector('[data-chart-frame="loaded"]')
  const plot = (frame.querySelector("svg.ts-chart") ?? frame.querySelector("canvas")).getBoundingClientRect()
  const nodes = [
    ...frame.querySelectorAll('.chart-point-label[font-weight="600"], [aria-hidden] > .font-semibold'),
  ].filter((node) => Number(getComputedStyle(node).opacity) > 0)
  const boxes = nodes.map((node) => node.getBoundingClientRect())
  const outside = nodes.filter((_, index) => {
    const box = boxes[index]
    return (
      box.left < plot.left - 1 ||
      box.right > plot.right + 1 ||
      box.top < plot.top - 1 ||
      box.bottom > plot.bottom + 1
    )
  })
  const collisions = boxes.flatMap((a, index) =>
    boxes
      .slice(index + 1)
      .flatMap((b, offset) =>
        a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
          ? [`${nodes[index].textContent} / ${nodes[index + 1 + offset].textContent}`]
          : [],
      ),
  )

  return {
    named: nodes.length,
    outside: outside.map((node) => node.textContent),
    collisions,
    pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
  }
}

/** The models on the chart, by the key's names: the 3D chart leaves out any without a depth value. */
function readPlotted() {
  const points = Array.from(
    document.querySelectorAll("[data-plot-3d-point]"),
    (point) => point.textContent,
  )
  return Array.from(
    document.querySelectorAll('[aria-label^="Highlight "]'),
    (entry) => entry.getAttribute("aria-label").replace("Highlight ", ""),
  ).filter((name) => points.length === 0 || points.some((point) => point.startsWith(name)))
}

/**
 * The names drawn at full strength and on screen; a bar chart's captions wrap, so their lines are
 * joined.
 */
function readLit() {
  const frame = document.querySelector('[data-chart-frame="loaded"]')
  const lit = (node) => {
    const box = node.getBoundingClientRect()
    const shown = box.left >= -1 && box.right <= window.innerWidth + 1
    return shown && Number(getComputedStyle(node).opacity) > 0.9
  }
  const captions = new Map()
  for (const line of frame.querySelectorAll('[data-ts-key*=":name:"]')) {
    const group = line.getAttribute("data-ts-key").replace(/:name:\d+$/, "")
    if (lit(line)) captions.set(group, [captions.get(group), line.textContent].filter(Boolean).join(" "))
  }
  const names = [
    ...frame.querySelectorAll('.chart-point-label[font-weight="600"], [aria-hidden] > .font-semibold'),
  ]
  return [
    ...captions.values(),
    // A 3D name holds its effort tier in a child of its own.
    ...names.filter(lit).map((node) => node.firstChild.textContent),
  ]
}

export default async function phoneNames({ page, context, step, check }) {
  const touch = await context.newCDPSession(page)
  // The page opens its phone defaults, four models and a log cost, on a phone's user agent.
  await touch.send("Emulation.setUserAgentOverride", { userAgent: IPHONE })
  await page.setViewportSize({ width: WIDTH, height: 844 })

  async function open(view) {
    const models = MODELS ? `&models=${encodeURIComponent(JSON.stringify(MODELS))}` : ""
    await page.goto(`/?x=cost&y=score${VIEWS[view]}${models}`)
    await page.waitForSelector('[data-chart-frame="loaded"]')
    await page.waitForTimeout(3000)
  }

  async function drag(from, to) {
    const send = (type, touchPoints) => touch.send("Input.dispatchTouchEvent", { type, touchPoints })
    await send("touchStart", [from])
    for (let move = 1; move <= 14; move += 1) {
      const share = move / 14
      await send("touchMove", [
        { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share },
      ])
      await page.waitForTimeout(16)
    }
    await send("touchEnd", [])
    await page.waitForTimeout(600)
  }

  /** Where to drag across the cube: below the dev server's own floating button, which takes a touch. */
  async function turningHeight() {
    const canvas = await page.locator("canvas").boundingBox()
    return canvas.y + canvas.height * 0.7
  }

  function checkNames(names, where) {
    check(names.outside.length === 0, `${where}: names inside the plot, not ${names.outside}`)
    check(names.collisions.length === 0, `${where}: no names collide, got ${names.collisions}`)
    check(names.pageOverflow <= 0, `${where}: the page doesn't scroll sideways`)
  }

  for (const view of ["scatter", "quadrant"]) {
    await step(`${view} names`, async () => {
      await open(view)
      const names = await page.evaluate(readNames)
      check(names.named > 0, `${view}: some models are named`)
      checkNames(names, view)
      return names.named
    })
  }

  for (const view of ["scatter", "quadrant", "bars"]) {
    await step(`${view} takes a near miss`, async () => {
      await open(view)
      // The mark nearest the screen's middle, clear of the dev server's own floating button.
      const spot = await page.evaluate(() => {
        const middle = window.innerWidth / 2
        const marks = document.querySelectorAll(
          '.ts-chart__marks rect[class*="chart-logo"], [data-ts-key$=":bars"] > *',
        )
        const spots = Array.from(marks, (mark) => {
          const box = mark.getBoundingClientRect()
          return { x: box.left + box.width / 2, y: box.top - 12 }
        })
        return spots.toSorted((a, b) => Math.abs(a.x - middle) - Math.abs(b.x - middle))[0]
      })
      await page.touchscreen.tap(spot.x, spot.y)
      await page.waitForTimeout(500)
      const card = await page.locator(".ts-chart-tooltip").boundingBox()
      check(card != null, `${view}: a tap 12px off a mark opens its card`)
      check(card.x >= 0 && card.x + card.width <= WIDTH, `${view}: the card is on screen`)
      return card
    })
  }

  for (const view of Object.keys(VIEWS)) {
    await step(`${view} names whatever the key holds`, async () => {
      await open(view)
      const entries = page.getByRole("button", { name: /^Highlight / })
      const plotted = await page.evaluate(readPlotted)
      const unnamed = []
      for (const entry of await entries.all()) {
        const model = (await entry.getAttribute("aria-label")).replace("Highlight ", "")
        await entry.tap()
        await page.waitForTimeout(900)
        if (!plotted.includes(model)) continue
        if (!(await page.evaluate(readLit)).includes(model)) unnamed.push(model)
        if (view !== "bars") checkNames(await page.evaluate(readNames), `${view} holding ${model}`)
      }
      check(unnamed.length === 0, `${view}: every held model is named, not ${unnamed}`)
      return plotted.length
    })
  }

  await step("the cube turns with its names", async () => {
    await open("3d")
    const y = await turningHeight()
    const spots = () =>
      page.evaluate(() =>
        Array.from(
          document.querySelectorAll('[data-chart-frame="loaded"] [aria-hidden] > .font-semibold'),
          (name) => name.style.transform,
        ).join(),
      )
    const counts = []
    for (let turn = 0; turn < 6; turn += 1) {
      const names = await page.evaluate(readNames)
      checkNames(names, `3D turn ${turn}`)
      counts.push(names.named)
      const before = await spots()
      await drag({ x: WIDTH - 60, y }, { x: 60, y })
      check((await spots()) !== before, `3D turn ${turn}: the cube turned`)
    }
    check((await page.evaluate(() => window.scrollY)) === 0, "dragging across keeps the page still")
    return counts
  })

  await step("the cube stops drawing after a swipe", async () => {
    await page.addInitScript(() => {
      const request = window.requestAnimationFrame.bind(window)
      window.framesAsked = 0
      window.requestAnimationFrame = (callback) => {
        window.framesAsked += 1
        return request(callback)
      }
    })
    await open("3d")
    const y = await turningHeight()
    const before = await page.evaluate(() => window.framesAsked)
    await drag({ x: WIDTH - 60, y }, { x: WIDTH - 160, y: y - 8 })
    await page.waitForTimeout(3000)
    const settled = await page.evaluate(() => window.framesAsked)
    await page.waitForTimeout(1500)
    const after = await page.evaluate(() => window.framesAsked)
    check(settled > before, `the swipe draws, from ${before} to ${settled}`)
    check(after === settled, `the cube is idle 3s after a swipe, not ${after - settled} draws later`)
    return { swipe: settled - before, idle: after - settled }
  })

  await step("a finger up the cube scrolls the page", async () => {
    await open("3d")
    const canvas = await page.locator("canvas").boundingBox()
    const y = canvas.y + canvas.height / 2
    await drag({ x: WIDTH / 2, y }, { x: WIDTH / 2, y: y - 250 })
    const scrolled = await page.evaluate(() => window.scrollY)
    check(scrolled > 50, `the page scrolled, got ${scrolled}px`)
    return scrolled
  })
}
