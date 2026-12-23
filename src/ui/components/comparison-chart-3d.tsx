import { useProvidersInfo } from "#/ui/lib/use-providers-info"
import { RiChatQuoteLine, RiDragMove2Line } from "@remixicon/react"
import { OrbitControls } from "@react-three/drei"
import { Canvas, invalidate, useFrame, useThree } from "@react-three/fiber"
import { Link } from "@tanstack/react-router"
import { type ComponentRef, useEffect, useMemo, useRef, useState } from "react"
import * as THREE from "three"

import type { Metric } from "#/ui/lib/metrics"
import type { ProviderName } from "#/server/api"
import type { Model } from "#/ui/lib/model-view"
import type { ChartExamples } from "#/ui/lib/examples"
import type { AxisScale, PlotAxis, PlotData, PlotSeries } from "#/ui/lib/comparison-plot-data"

import { ChartImportButton } from "#/ui/components/chart-import-button"
import { ChartShareMenu } from "#/ui/components/chart-share-menu"
import { DataState } from "#/ui/components/data-state"
import { PointDetails } from "#/ui/components/point-details"
import { Button, buttonVariants } from "#/ui/components/ui/button"
import {
  CHART_ACTIVE_SCALE,
  CHART_AXIS_TITLE_SIZE,
  CHART_GRID_OPACITY,
  CHART_RULING_OPACITY,
  CHART_TICK_SIZE,
  CHART_TOOLTIP_CLASS,
  CHART_TOOLTIP_GAP,
  CHART_TOOLTIP_WIDTH,
  chartFontRem,
  DIMMED_OPACITY,
} from "#/ui/lib/chart-styles"
import { glPlotImage } from "#/ui/lib/chart-image"
import { minorRulings } from "#/ui/lib/paper-rulings"
import {
  buildPlotData,
  describePlot,
  metricTicks,
  unitPosition,
} from "#/ui/lib/comparison-plot-data"
import {
  CHART_FRAME_CLASS,
  CHART_LOADED_FRAME_CLASS,
  CHART_PLOT_CLASS,
  CHART_TOOLBAR_BUTTON_CLASS,
  CHART_TOOLBAR_CLASS,
  CHART_TOOLBAR_ACTIONS_CLASS,
  CHART_TOOLBAR_CONTROLS_CLASS,
} from "#/ui/lib/layout-styles"
import {
  formatMetric,
  metricAxisLabel,
  isRatioMetric,
  metricAxisTitle,
  metricPresentation,
} from "#/ui/lib/metrics"
import {
  boxesOverlap,
  buildSeriesLabels,
  isLit,
  LABEL_COLLISION_GAP,
  LABEL_EFFORT_SIZE,
  LABEL_NAME_SIZE,
  NARROW_CHART_WIDTH,
  NARROW_LABEL_TYPE,
  placeSeriesLabels,
  type LabelBounds,
  type LabelPosition,
  type PlacedLabel,
} from "#/ui/lib/plot-labels"
import { useSetting } from "#/ui/lib/settings"
import { useThemeColors } from "#/ui/lib/theme-colors"
import { cn } from "#/ui/lib/utils"
import { useReducedMotion } from "#/ui/lib/use-reduced-motion"
import { lensWidening, PLOT_CAMERA_FOV, plotCameraFov } from "#/ui/lib/plot-camera"
import { optimalRegion, type OptimalRegion } from "#/ui/lib/optimal-region"

/**
 * `in` grows the cube out of the flat 2D framing, `out` collapses it back,
 * `instant` skips straight to the finished perspective for deep links.
 */
export type MorphPhase = "instant" | "in" | "out"

type SphericalView = { yaw: number; pitch: number; radius: number }

type LabelItem = {
  key: string
  text: string
  title?: string
  /** Effort tier drawn under a point label's model name; null for axis furniture. */
  effort?: string | null
  color?: string
  kind: "axis" | "tick" | "point"
  /** Fixed world anchor; points carry one, axis labels resolve theirs per frame. */
  base?: THREE.Vector3
  /** Axis-attached labels ride whichever edge is currently outermost. */
  axis?: PlotAxis
  fraction?: number
  series?: PlotSeries
  /** Every effort variant of the labelled model, so hovering any of them lights it. */
  pointIds?: Set<string>
  fadeWithDepth?: boolean
  /** Pixels to push the label perpendicular to its axis, away from the cube. */
  screenOffset?: number
}

/** Which side of each perpendicular axis an edge sits on, as -1 or 1. */
type EdgeSigns = Record<PlotAxis, number>

/** Shared mutable scene state, kept off React so camera frames never rerender. */
type SceneRefs = {
  depth: number
  activeId: string | null
}

type PlotControls = ComponentRef<typeof OrbitControls>

const AXES = ["x", "y", "z"] as const
const CUBE_HALF = 1
/** Tuned so a point reads at the 2D chart's 10px diameter from the default camera. */
const POINT_RADIUS = 0.026
/** Logo sprites span a sphere's diameter, so switching markers keeps the cube's density. */
const LOGO_SPRITE_SIZE = POINT_RADIUS * 2
/** Logos are rasterized once at this size, then scaled by the GPU. */
const LOGO_TEXTURE_PIXELS = 128
const ACTIVE_POINT_SCALE = CHART_ACTIVE_SCALE
const RUN_OPACITY = 0.55
const MORPH_DURATION = 0.7
const PRESET_DURATION = 0.55
const VIEW_RADIUS = 5.4
const ORBIT_VIEW: SphericalView = { yaw: 0.72, pitch: 0.42, radius: VIEW_RADIUS }
/** The camera framing the cube collapses into, matched to the flat 2D plot. */
const MORPH_VIEW: SphericalView = { yaw: 0, pitch: 0, radius: 4 }
const VIEW_PRESETS: Record<string, SphericalView> = {
  Perspective: ORBIT_VIEW,
  Front: { yaw: 0, pitch: 0, radius: VIEW_RADIUS },
  Top: { yaw: 0, pitch: Math.PI / 2 - 0.02, radius: VIEW_RADIUS },
}
const TICK_TARGET = 6
/** Same type scale the 2D chart's SVG axes use. */
const LABEL_SIZES: Record<LabelItem["kind"], number> = {
  axis: CHART_AXIS_TITLE_SIZE,
  tick: CHART_TICK_SIZE,
  point: LABEL_NAME_SIZE,
}
/**
 * Label distances are pixels, not world units. A world-space offset is scaled by
 * perspective, so near labels drift further out than far ones and the column stops
 * reading as a straight line beside the axis.
 */
const TICK_LABEL_PIXELS = 20
const AXIS_TITLE_PIXELS = 54
/** Pixels a narrow frame gives up from the cube's width so its ticks aren't cut at the edge. */
const NARROW_GUTTER = 32
/** Under this width, a tablet's frame or less, names are placed as the 2D chart places them. */
const PLACED_NAMES_WIDTH = 960
/** An axis title wider than this share of a narrow frame drops its unit; its ticks carry it. */
const NARROW_TITLE_SHARE = 0.5
/**
 * Camera movement too small to see, by the orbit controls' own measure. Their damping shrinks for
 * ever without reaching zero, so an exact comparison would never let the chart stop drawing.
 */
const CAMERA_STILL = 1e-6
/** Room a narrow frame keeps between a name and its edge. */
const POINT_LABEL_INSET = 4
/** Lifts the card so it sits beside the point rather than under the cursor. */
const TOOLTIP_RISE = 56
const TOOLTIP_SAFE_BOTTOM = 190
/** How faintly the optimal corner is tinted: a wash with no outline, so it never reads as a mark. */
const OPTIMAL_FILL_OPACITY = 0.05
/** Pulls the corner's faces just inside the cube, so they never fight the frame's walls. */
const OPTIMAL_INSET = 0.004
/** Pixels a click may travel and still not be an orbit drag: three-fiber's own miss threshold. */
const MAX_CLICK_TRAVEL = 2
/** How long a card with a link stays after the pointer leaves its point, to be reached. */
const CARD_REACH_MS = 300

function viewPosition(view: SphericalView, target = new THREE.Vector3()) {
  const horizontal = view.radius * Math.cos(view.pitch)

  return target.set(
    horizontal * Math.sin(view.yaw),
    view.radius * Math.sin(view.pitch),
    horizontal * Math.cos(view.yaw),
  )
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function easeOutQuart(progress: number) {
  return 1 - (1 - progress) ** 4
}

function unitToScene(unit: number) {
  return (unit - 0.5) * 2 * CUBE_HALF
}

const SIGN_PAIRS = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
] as const

/** A point at `fraction` along one of the four cube edges parallel to `axis`. */
function edgePoint(
  axis: PlotAxis,
  fraction: number,
  signs: EdgeSigns,
  depth: number,
  target: THREE.Vector3,
) {
  const [first, second] = WALL_PLANE[axis]
  const coordinate: EdgeSigns = { x: 0, y: 0, z: 0 }

  coordinate[axis] = unitToScene(fraction)
  coordinate[first] = signs[first] * CUBE_HALF
  coordinate[second] = signs[second] * CUBE_HALF

  return target.set(coordinate.x, coordinate.y, coordinate.z * depth)
}

type FrameReaderFn = () => HTMLCanvasElement

/**
 * Hands image export a way to draw a frame on demand. The canvas keeps no copy of its
 * last frame, so the export renders one and reads it before the browser clears it.
 */
function FrameReader({ reader }: { reader: React.RefObject<FrameReaderFn | null> }) {
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  const camera = useThree((state) => state.camera)

  useEffect(() => {
    reader.current = () => {
      gl.render(scene, camera)

      return gl.domElement
    }

    return () => {
      reader.current = null
    }
  }, [camera, gl, reader, scene])

  return null
}

function supportsWebGL() {
  try {
    const canvas = document.createElement("canvas")

    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"))
  } catch {
    return false
  }
}

/** Ticks sitting on the frame itself would z-fight with the cube edges. */
function interior(fraction: number) {
  return fraction > 0.001 && fraction < 0.999
}

/** The two in-plane axes for a wall named by its normal. */
const WALL_PLANE: Record<PlotAxis, [PlotAxis, PlotAxis]> = {
  x: ["y", "z"],
  y: ["x", "z"],
  z: ["x", "y"],
}
const WALL_SIDES = [-1, 1] as const

/**
 * One wall's lines at the given unit fractions along each in-plane axis: the grid, ruled
 * at the same tick values the axis labels use so every line lands on a labelled value,
 * or the finer rulings between them.
 */
function wallLinePositions(
  normal: PlotAxis,
  side: number,
  fractions: Record<PlotAxis, Array<number>>,
) {
  const positions: Array<number> = []
  const [first, second] = WALL_PLANE[normal]
  const vertex = (firstValue: number, secondValue: number) => {
    const coordinate: Record<PlotAxis, number> = { x: 0, y: 0, z: 0 }

    coordinate[normal] = side * CUBE_HALF
    coordinate[first] = firstValue
    coordinate[second] = secondValue

    positions.push(coordinate.x, coordinate.y, coordinate.z)
  }

  for (const fraction of fractions[first].filter(interior)) {
    vertex(unitToScene(fraction), -CUBE_HALF)
    vertex(unitToScene(fraction), CUBE_HALF)
  }

  for (const fraction of fractions[second].filter(interior)) {
    vertex(-CUBE_HALF, unitToScene(fraction))
    vertex(CUBE_HALF, unitToScene(fraction))
  }

  return new Float32Array(positions)
}

function lineGeometry(positions: Float32Array) {
  const geometry = new THREE.BufferGeometry()

  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3))

  return geometry
}

/** The sheet's minor rulings between the ticks, on every axis, in unit fractions. */
function rulingFractions(gridFractions: Record<PlotAxis, Array<number>>) {
  const fractions: Record<PlotAxis, Array<number>> = { x: [], y: [], z: [] }

  for (const axis of AXES) fractions[axis] = minorRulings(gridFractions[axis], 0, 1)

  return fractions
}

/**
 * The cube's edges and the three walls behind the data: each wall carries the grid at the
 * labelled ticks and the finer rulings between them, so the walls read as three sheets
 * of graph paper folded into a corner. Without `paper`, the walls carry the grid alone.
 */
function PlotFrame({
  borderColor,
  gridColor,
  rulingColor,
  gridFractions,
  paper,
  scene,
}: {
  borderColor: string
  gridColor: string
  rulingColor: string
  gridFractions: Record<PlotAxis, Array<number>>
  paper: boolean
  scene: React.RefObject<SceneRefs>
}) {
  const groupRef = useRef<THREE.Group>(null)
  const wallRefs = useRef<Array<THREE.LineSegments | null>>([])
  const rulingRefs = useRef<Array<THREE.LineSegments | null>>([])
  const appliedDepth = useRef(-1)
  const box = useMemo(() => new THREE.BoxGeometry(2 * CUBE_HALF, 2 * CUBE_HALF, 2 * CUBE_HALF), [])
  const walls = useMemo(() => {
    const minor = paper ? rulingFractions(gridFractions) : { x: [], y: [], z: [] }

    return AXES.flatMap((normal) =>
      WALL_SIDES.map((side) => ({
        key: `${normal}${side}`,
        normal,
        side,
        geometry: lineGeometry(wallLinePositions(normal, side, gridFractions)),
        rulings: lineGeometry(wallLinePositions(normal, side, minor)),
      })),
    )
  }, [gridFractions, paper])

  useEffect(
    () => () => {
      box.dispose()
      for (const wall of walls) {
        wall.geometry.dispose()
        wall.rulings.dispose()
      }
    },
    [box, walls],
  )

  useFrame((state) => {
    const group = groupRef.current

    if (group && appliedDepth.current !== scene.current.depth) {
      appliedDepth.current = scene.current.depth
      group.scale.z = Math.max(scene.current.depth, 0.0001)
    }

    // Only the walls the camera looks at from behind stay ruled, so the grid always
    // sits as a backdrop rather than crossing in front of the data.
    for (const [index, wall] of walls.entries()) {
      const behind = state.camera.position[wall.normal] * wall.side < 0
      const node = wallRefs.current[index]
      const ruled = rulingRefs.current[index]

      if (node) node.visible = behind
      if (ruled) ruled.visible = behind
    }
  })

  return (
    <group ref={groupRef}>
      <lineSegments>
        <edgesGeometry args={[box]} />
        <lineBasicMaterial color={borderColor} />
      </lineSegments>
      {walls.map((wall, index) => (
        <group key={wall.key}>
          <lineSegments
            ref={(node) => {
              rulingRefs.current[index] = node
            }}
            geometry={wall.rulings}
            visible={false}
          >
            <lineBasicMaterial color={rulingColor} transparent opacity={CHART_RULING_OPACITY} />
          </lineSegments>
          <lineSegments
            ref={(node) => {
              wallRefs.current[index] = node
            }}
            geometry={wall.geometry}
            visible={false}
          >
            <lineBasicMaterial color={gridColor} transparent opacity={CHART_GRID_OPACITY} />
          </lineSegments>
        </group>
      ))}
    </group>
  )
}

/**
 * The optimal corner: a faint wash of the success colour, with no outline, over the part of
 * the cube where a model sits on the better half of every axis that has one. Only its near
 * faces are filled,
 * so each pixel is tinted once, and without writing depth, so the points inside it stay
 * visible through them. It squashes with the cube as it morphs, collapsing to the 2D
 * plot's best quadrant.
 */
function OptimalZone({
  region,
  color,
  scene,
}: {
  region: OptimalRegion
  color: string
  scene: React.RefObject<SceneRefs>
}) {
  const groupRef = useRef<THREE.Group>(null)
  const appliedDepth = useRef(-1)
  const box = useMemo(() => {
    const extent = (axis: PlotAxis) => {
      const from = Math.max(unitToScene(region.spans[axis].from), -CUBE_HALF + OPTIMAL_INSET)
      const to = Math.min(unitToScene(region.spans[axis].to), CUBE_HALF - OPTIMAL_INSET)

      return { size: to - from, middle: (from + to) / 2 }
    }
    const x = extent("x")
    const y = extent("y")
    const z = extent("z")
    const geometry = new THREE.BoxGeometry(x.size, y.size, z.size)

    geometry.translate(x.middle, y.middle, z.middle)

    return geometry
  }, [region])
  useEffect(() => () => box.dispose(), [box])

  useFrame(() => {
    const group = groupRef.current

    if (group && appliedDepth.current !== scene.current.depth) {
      appliedDepth.current = scene.current.depth
      group.scale.z = Math.max(scene.current.depth, 0.0001)
    }
  })

  return (
    <group ref={groupRef}>
      <mesh geometry={box} renderOrder={1}>
        <meshBasicMaterial
          color={color}
          transparent
          opacity={OPTIMAL_FILL_OPACITY}
          depthWrite={false}
        />
      </mesh>
    </group>
  )
}

/**
 * Rasterizes each vendor logo into a white silhouette, so a sprite's colour tints it to the
 * vendor hue. A logo that fails to load keeps its point a sphere.
 */
function useLogoTextures(urls: ReadonlyArray<string>) {
  const [textures, setTextures] = useState<ReadonlyMap<string, THREE.Texture>>(() => new Map())
  const urlKey = urls.join("\n")

  useEffect(() => {
    let cancelled = false
    const loaded = new Map<string, THREE.Texture>()

    for (const url of urlKey === "" ? [] : urlKey.split("\n")) {
      const image = new Image()

      image.addEventListener("load", () => {
        if (cancelled) return

        const canvas = document.createElement("canvas")
        canvas.width = LOGO_TEXTURE_PIXELS
        canvas.height = LOGO_TEXTURE_PIXELS
        const context = canvas.getContext("2d")
        if (!context) return

        const scale = LOGO_TEXTURE_PIXELS / Math.max(image.width || 1, image.height || 1)
        const width = (image.width || 1) * scale
        const height = (image.height || 1) * scale
        context.drawImage(
          image,
          (LOGO_TEXTURE_PIXELS - width) / 2,
          (LOGO_TEXTURE_PIXELS - height) / 2,
          width,
          height,
        )
        context.globalCompositeOperation = "source-in"
        context.fillStyle = "#ffffff"
        context.fillRect(0, 0, LOGO_TEXTURE_PIXELS, LOGO_TEXTURE_PIXELS)

        const texture = new THREE.CanvasTexture(canvas)
        texture.colorSpace = THREE.SRGBColorSpace
        loaded.set(url, texture)
        setTextures(new Map(loaded))
        invalidate()
      })
      image.src = url
    }

    return () => {
      cancelled = true
      for (const texture of loaded.values()) texture.dispose()
      setTextures(new Map())
    }
  }, [urlKey])

  return textures
}

/** Undoes the shrinking a narrow frame's wider lens gives the points, though not the cube. */
function markerScale(camera: THREE.Camera) {
  return camera instanceof THREE.PerspectiveCamera ? lensWidening(camera.fov) : 1
}

function PlotPoints({
  data,
  highlight,
  positions,
  haloColor,
  resolveColor,
  scene,
  onHover,
  onPick,
}: {
  data: PlotData
  highlight: string | null
  positions: Array<THREE.Vector3>
  haloColor: string
  resolveColor: (value: string) => string
  scene: React.RefObject<SceneRefs>
  onHover: (id: string | null) => void
  onPick: (id: string) => void
}) {
  const meshesRef = useRef<Array<THREE.Object3D | null>>([])
  const haloRef = useRef<THREE.Mesh>(null)
  const appliedDepth = useRef(-1)
  const geometry = useMemo(() => new THREE.SphereGeometry(POINT_RADIUS, 24, 16), [])
  const haloGeometry = useMemo(() => new THREE.SphereGeometry(POINT_RADIUS * 1.75, 24, 16), [])
  const materials = useMemo(() => {
    const byColor = new Map<string, Record<"lit" | "dimmed", THREE.MeshBasicMaterial>>()

    for (const point of data.points) {
      if (byColor.has(point.color)) continue
      const color = resolveColor(point.color)

      byColor.set(point.color, {
        lit: new THREE.MeshBasicMaterial({ color }),
        dimmed: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: DIMMED_OPACITY }),
      })
    }

    return byColor
  }, [data, resolveColor])
  const logoUrls = useMemo(
    () =>
      [
        ...new Set(data.points.flatMap((point) => (point.logoUrl ? [point.logoUrl] : []))),
      ].toSorted(),
    [data],
  )
  const textures = useLogoTextures(logoUrls)
  // One sprite material per vendor colour and logo; the texture is white, so colour tints it.
  const spriteMaterials = useMemo(() => {
    const byMarker = new Map<string, Record<"lit" | "dimmed", THREE.SpriteMaterial>>()

    for (const point of data.points) {
      const texture = point.logoUrl ? textures.get(point.logoUrl) : undefined
      const key = `${point.color}\n${point.logoUrl}`
      if (!texture || byMarker.has(key)) continue

      const paint = {
        map: texture,
        color: resolveColor(point.color),
        transparent: true,
        alphaTest: 0.1,
      }

      byMarker.set(key, {
        lit: new THREE.SpriteMaterial(paint),
        dimmed: new THREE.SpriteMaterial({ ...paint, opacity: DIMMED_OPACITY }),
      })
    }

    return byMarker
  }, [data, resolveColor, textures])
  // `<line>` collides with the SVG intrinsic element, so the runs are plain three
  // objects mounted through `<primitive>`.
  const seriesLines = useMemo(
    () =>
      data.series
        .filter((series) => series.points.length > 1)
        .map((series) => {
          const bufferGeometry = new THREE.BufferGeometry()
          const attribute = new THREE.BufferAttribute(new Float32Array(series.points.length * 3), 3)

          for (const [pointIndex, point] of series.points.entries()) {
            const position = positions[point.index]

            attribute.setXYZ(pointIndex, position.x, position.y, position.z * scene.current.depth)
          }

          bufferGeometry.setAttribute("position", attribute)
          bufferGeometry.computeBoundingSphere()

          const object = new THREE.Line(
            bufferGeometry,
            new THREE.LineBasicMaterial({
              color: resolveColor(series.color),
              transparent: true,
              opacity: RUN_OPACITY,
            }),
          )

          return { series, object, attribute }
        }),
    [data, positions, resolveColor, scene],
  )
  useEffect(
    () => () => {
      geometry.dispose()
      haloGeometry.dispose()
      for (const { lit, dimmed } of materials.values()) {
        lit.dispose()
        dimmed.dispose()
      }
      for (const entry of seriesLines) {
        entry.object.geometry.dispose()
        entry.object.material.dispose()
      }
    },
    [geometry, haloGeometry, materials, seriesLines],
  )
  // Sprite materials turn over as each logo loads; that must not dispose the spheres and lines.
  useEffect(
    () => () => {
      for (const { lit, dimmed } of spriteMaterials.values()) {
        lit.dispose()
        dimmed.dispose()
      }
    },
    [spriteMaterials],
  )

  useFrame(({ camera }) => {
    const depth = scene.current.depth
    const activeId = scene.current.activeId
    const markers = markerScale(camera)
    let needsFrame = false

    if (appliedDepth.current !== depth) {
      appliedDepth.current = depth

      for (const [index, mesh] of meshesRef.current.entries()) {
        const position = positions[index]

        if (mesh && position) mesh.position.set(position.x, position.y, position.z * depth)
      }

      for (const entry of seriesLines) {
        for (const [pointIndex, point] of entry.series.points.entries()) {
          const position = positions[point.index]

          entry.attribute.setXYZ(pointIndex, position.x, position.y, position.z * depth)
        }
        entry.attribute.needsUpdate = true
        entry.object.geometry.computeBoundingSphere()
        entry.object.visible = true
      }
    }

    // Hover growth eases in refs so a hovered point never triggers a React render loop.
    for (const [index, mesh] of meshesRef.current.entries()) {
      if (!mesh) continue

      // Sprites carry their size in their scale; spheres carry it in their geometry.
      const base = markers * (mesh instanceof THREE.Sprite ? LOGO_SPRITE_SIZE : 1)
      const target = data.points[index]?.id === activeId ? ACTIVE_POINT_SCALE : 1
      const next = THREE.MathUtils.lerp(mesh.scale.x / base, target, 0.24)

      if (Math.abs(next - target) < 0.002) mesh.scale.setScalar(target * base)
      else {
        mesh.scale.setScalar(next * base)
        needsFrame = true
      }
    }

    const halo = haloRef.current

    if (halo) {
      const activeIndex = activeId == null ? -1 : (data.pointById.get(activeId)?.index ?? -1)
      const position = activeIndex === -1 ? null : positions[activeIndex]

      halo.visible = position != null
      halo.scale.setScalar(markers)
      if (position) halo.position.set(position.x, position.y, position.z * depth)
    }

    if (needsFrame) invalidate()
  })

  return (
    <group>
      {seriesLines.map((entry) => (
        <primitive
          key={entry.series.key}
          object={entry.object}
          material-opacity={
            isLit(entry.series, highlight) ? RUN_OPACITY : RUN_OPACITY * DIMMED_OPACITY
          }
        />
      ))}

      {data.points.map((point, index) => {
        const position: [number, number, number] = [
          positions[index].x,
          positions[index].y,
          positions[index].z * scene.current.depth,
        ]
        const paint = highlight == null || point.model.model === highlight ? "lit" : "dimmed"
        const spriteMaterial = spriteMaterials.get(`${point.color}\n${point.logoUrl}`)?.[paint]
        const pointer = {
          onPointerOver: (event: { stopPropagation: () => void }) => {
            event.stopPropagation()
            document.body.style.cursor = "pointer"
            onHover(point.id)
          },
          onPointerOut: () => {
            document.body.style.cursor = ""
            onHover(null)
          },
          onClick: (event: { stopPropagation: () => void; delta: number }) => {
            event.stopPropagation()
            if (event.delta <= MAX_CLICK_TRAVEL) onPick(point.id)
          },
        }
        const ref = (node: THREE.Object3D | null) => {
          meshesRef.current[index] = node
        }

        // Sprites always face the camera, so a logo reads the same from any orbit angle.
        return spriteMaterial ? (
          <sprite
            key={point.id}
            userData={{ plotPoint: point.id }}
            ref={ref}
            material={spriteMaterial}
            position={position}
            scale={LOGO_SPRITE_SIZE}
            {...pointer}
          />
        ) : (
          <mesh
            key={point.id}
            userData={{ plotPoint: point.id }}
            ref={ref}
            geometry={geometry}
            material={materials.get(point.color)?.[paint]}
            position={position}
            {...pointer}
          />
        )
      })}

      <mesh ref={haloRef} geometry={haloGeometry} visible={false}>
        <meshBasicMaterial color={haloColor} transparent opacity={0.3} side={THREE.BackSide} />
      </mesh>
    </group>
  )
}

/**
 * Owns every animated camera value. Runs entirely on refs and `invalidate()`, so the
 * WebGL loop stops the moment the cube settles.
 */
function CameraDirector({
  controls,
  onExitComplete,
  phase,
  preset,
  reduceMotion,
  scene,
}: {
  controls: React.RefObject<PlotControls | null>
  onExitComplete?: () => void
  phase: MorphPhase
  /** The nonce re-fires the tween when the same preset is picked again after a drag. */
  preset: { name: string; nonce: number }
  reduceMotion: boolean
  scene: React.RefObject<SceneRefs>
}) {
  const camera = useThree((state) => state.camera)
  const { width, height } = useThree((state) => state.size)
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return
    camera.fov = plotCameraFov(
      width / height,
      width < NARROW_CHART_WIDTH ? NARROW_GUTTER / width : 0,
    )
    camera.updateProjectionMatrix()
    invalidate()
  }, [camera, width, height])
  const exitCompleteRef = useRef(onExitComplete)
  const firstPreset = useRef(true)
  const tween = useRef({
    active: false,
    elapsed: 0,
    duration: MORPH_DURATION,
    from: new THREE.Vector3(),
    to: new THREE.Vector3(),
    fromDepth: 1,
    toDepth: 1,
    settlesFlat: false,
  })

  exitCompleteRef.current = onExitComplete

  function start(view: SphericalView, depth: number, duration: number, settlesFlat = false) {
    const current = tween.current

    current.from.copy(camera.position)
    viewPosition(view, current.to)
    current.fromDepth = scene.current.depth
    current.toDepth = depth
    current.elapsed = 0
    current.duration = duration
    current.settlesFlat = settlesFlat
    current.active = true
    invalidate()
  }

  function settle(view: SphericalView, depth: number) {
    viewPosition(view, camera.position)
    camera.lookAt(0, 0, 0)
    scene.current.depth = depth
    controls.current?.update()
    invalidate()
  }

  useEffect(() => {
    if (phase === "instant") return

    const view = phase === "out" ? MORPH_VIEW : ORBIT_VIEW
    const depth = phase === "out" ? 0 : 1

    if (reduceMotion) {
      settle(view, depth)
      if (phase === "out") exitCompleteRef.current?.()
      return
    }

    start(view, depth, MORPH_DURATION, phase === "out")
    // The tween reads the live camera, so only the phase should restart it.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, reduceMotion])

  useEffect(() => {
    // The mounted camera already sits at its preset; only later picks should animate.
    if (firstPreset.current) {
      firstPreset.current = false
      return
    }

    const view = VIEW_PRESETS[preset.name]

    if (!view) return

    // A preset picked mid-entrance wins, and still finishes opening the cube.
    const targetDepth = phase === "out" ? 0 : 1

    if (reduceMotion) {
      settle(view, targetDepth)
      return
    }

    start(view, targetDepth, PRESET_DURATION)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [preset])

  useFrame((_state, delta) => {
    const current = tween.current

    if (!current.active) return

    current.elapsed += delta
    const progress = Math.min(1, current.elapsed / current.duration)
    const eased = easeOutQuart(progress)

    if (controls.current) controls.current.enabled = false
    camera.position.lerpVectors(current.from, current.to, eased)
    camera.lookAt(0, 0, 0)
    scene.current.depth = current.fromDepth + (current.toDepth - current.fromDepth) * eased

    if (progress === 1) {
      current.active = false
      if (controls.current) {
        controls.current.enabled = true
        controls.current.update()
      }
      if (current.settlesFlat) exitCompleteRef.current?.()
    }

    invalidate()
  })

  return null
}

/**
 * Picks which of the four cube edges parallel to `axis` currently sits furthest
 * outside the silhouette, measured perpendicular to the axis on screen. That is the
 * edge the back-wall grid lines run to, so labels track the walls as they flip.
 */
function chooseAxisEdge(
  axis: PlotAxis,
  depth: number,
  camera: THREE.Camera,
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  probeStart: THREE.Vector3,
  probeEnd: THREE.Vector3,
  out: EdgeSigns,
) {
  const [first, second] = WALL_PLANE[axis]
  const candidate: EdgeSigns = { x: 0, y: 0, z: 0 }
  let bestDistance = -Infinity

  for (const [firstSign, secondSign] of SIGN_PAIRS) {
    candidate[first] = firstSign
    candidate[second] = secondSign

    edgePoint(axis, 0, candidate, depth, probeStart).project(camera)
    edgePoint(axis, 1, candidate, depth, probeEnd).project(camera)

    const startX = (probeStart.x * 0.5 + 0.5) * width
    const startY = (-probeStart.y * 0.5 + 0.5) * height
    const endX = (probeEnd.x * 0.5 + 0.5) * width
    const endY = (-probeEnd.y * 0.5 + 0.5) * height
    const deltaX = endX - startX
    const deltaY = endY - startY
    const length = Math.hypot(deltaX, deltaY) || 1
    // Displacement along the axis is the same for every candidate, so only the
    // perpendicular component separates them.
    const distance = Math.abs(
      (-deltaY / length) * ((startX + endX) / 2 - centerX) +
        (deltaX / length) * ((startY + endY) / 2 - centerY),
    )

    if (distance > bestDistance) {
      bestDistance = distance
      out[first] = firstSign
      out[second] = secondSign
      out[axis] = 0
    }
  }
}

/** Pixels a point spans either side of its centre, seen from the camera's present distance. */
function markerPixels(camera: THREE.Camera, height: number) {
  if (!(camera instanceof THREE.PerspectiveCamera)) return 0
  const halfFov = THREE.MathUtils.degToRad(camera.fov / 2)

  return (
    (POINT_RADIUS * markerScale(camera) * height) /
    (2 * Math.tan(halfFov) * camera.position.length())
  )
}

/** A point label's effort line, its only child element. */
function setEffort(node: HTMLElement, effort: string | null) {
  const line = node.firstElementChild

  if (line && line.textContent !== (effort ?? "")) line.textContent = effort
}

/** Whether a label names the model highlighted from outside the chart, which is always shown. */
function isHighlighted({ series }: LabelItem, highlight: string | null) {
  return highlight != null && series != null && isLit(series, highlight)
}

function restingOpacity({ series }: LabelItem, highlight: string | null) {
  return series == null || isLit(series, highlight) ? 1 : DIMMED_OPACITY
}

/** Writes a name where the shared placement put it, at a phone's label size. */
function drawPlacedLabel(node: HTMLElement, label: PlacedLabel) {
  const shift = { start: "0", middle: "-50%", end: "-100%" }[label.anchor]

  setEffort(node, label.effort)
  node.style.fontSize = chartFontRem(NARROW_LABEL_TYPE.name)
  node.style.lineHeight = "1"
  node.style.textAlign = label.anchor === "middle" ? "center" : label.anchor
  node.style.transform = `translate3d(${label.x.toFixed(1)}px, ${label.box.top.toFixed(1)}px, 0) translateX(${shift})`
}

/**
 * Sets an axis title, without its unit where the whole of it would crowd a narrow frame. The ticks
 * carry the unit, but not that the axis is on a log scale, so that stays.
 */
function fitTitle(node: HTMLElement, title: string, width: number) {
  node.textContent = title
  if (node.offsetWidth > width * NARROW_TITLE_SHARE) {
    const scale = title.endsWith("log scale)") ? " (log)" : ""

    node.textContent = title.replace(/ \([^)]*\)$/, scale)
  }
}

/**
 * The boxes a slanted title's own text covers, end to end. The one box around all of it takes in
 * the empty corners beside it, which is where a narrow frame's ticks are.
 */
function titleBoxes(x: number, y: number, width: number, height: number, radians: number) {
  const pieces = Math.max(1, Math.ceil(width / height))
  const piece = width / pieces
  const halfWidth = (Math.abs(piece * Math.cos(radians)) + Math.abs(height * Math.sin(radians))) / 2
  const halfHeight =
    (Math.abs(piece * Math.sin(radians)) + Math.abs(height * Math.cos(radians))) / 2

  return Array.from({ length: pieces }, (_, index): LabelBounds => {
    const along = (index + 0.5) * piece - width / 2
    const centerX = x + along * Math.cos(radians)
    const centerY = y + along * Math.sin(radians)

    return {
      left: centerX - halfWidth,
      right: centerX + halfWidth,
      top: centerY - halfHeight,
      bottom: centerY + halfHeight,
    }
  })
}

/** Undoes `drawPlacedLabel`, for a window widened past `PLACED_NAMES_WIDTH`. */
function resetPointLabel(node: HTMLElement, item: LabelItem) {
  setEffort(node, item.effort ?? null)
  node.style.fontSize = chartFontRem(LABEL_SIZES.point)
  node.style.lineHeight = ""
  node.style.textAlign = ""
}

/**
 * Projects label anchors to screen space and writes transforms straight to the DOM.
 * Keeping text in HTML gives crisp theme typography without an `<Html>` per point and
 * without a React render per frame. Short of a desktop's width it places the names as the 2D
 * chart does, beside whichever of a run's points has room as the cube turns.
 */
function LabelProjector({
  data,
  highlight,
  items,
  nodes,
  positions,
  scene,
}: {
  data: PlotData
  highlight: string | null
  positions: Array<THREE.Vector3>
  items: Array<LabelItem>
  nodes: React.RefObject<Array<HTMLElement | null>>
  scene: React.RefObject<SceneRefs>
}) {
  const sizes = useRef<Array<[number, number] | null>>([])
  /** The names last placed beside their points, by run; null while the frame is a desktop's. */
  const held = useRef<ReadonlyMap<string, PlacedLabel> | null>(null)
  const fittedWidth = useRef(0)
  /** Where the camera and depth last visibly moved to, to tell a turning cube from a still one. */
  const lastView = useRef({
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    depth: -1,
  })
  const anchor = useMemo(() => new THREE.Vector3(), [])
  const alongStart = useMemo(() => new THREE.Vector3(), [])
  const alongEnd = useMemo(() => new THREE.Vector3(), [])
  const origin = useMemo(() => new THREE.Vector3(), [])
  const probeStart = useMemo(() => new THREE.Vector3(), [])
  const probeEnd = useMemo(() => new THREE.Vector3(), [])
  const edges = useMemo<Record<PlotAxis, EdgeSigns>>(
    () => ({ x: { x: 0, y: 0, z: 0 }, y: { x: 0, y: 0, z: 0 }, z: { x: 0, y: 0, z: 0 } }),
    [],
  )

  useEffect(() => {
    sizes.current = items.map(() => null)
    invalidate()
  }, [items])

  useFrame((state) => {
    const depth = scene.current.depth
    const activeId = scene.current.activeId
    const { width, height } = state.size
    const narrow = width < NARROW_CHART_WIDTH
    const besidePoints = width < PLACED_NAMES_WIDTH
    const placed: Array<LabelBounds> = []
    const { camera } = state
    const last = lastView.current
    const moving =
      depth !== last.depth ||
      last.position.distanceToSquared(camera.position) > CAMERA_STILL ||
      8 * (1 - last.quaternion.dot(camera.quaternion)) > CAMERA_STILL

    if (moving) {
      last.depth = depth
      last.position.copy(camera.position)
      last.quaternion.copy(camera.quaternion)
    }
    if (fittedWidth.current !== width) {
      // How much of a title fits depends on the frame.
      if (narrow || fittedWidth.current < NARROW_CHART_WIDTH) sizes.current = items.map(() => null)
      fittedWidth.current = width
    }

    if (!besidePoints && held.current) {
      held.current = null
      sizes.current = items.map(() => null)
      for (const [index, item] of items.entries()) {
        const node = nodes.current[index]

        if (node && item.kind === "point") resetPointLabel(node, item)
      }
    }

    origin.set(0, 0, 0).project(state.camera)
    const centerX = (origin.x * 0.5 + 0.5) * width
    const centerY = (-origin.y * 0.5 + 0.5) * height

    for (const axis of AXES) {
      chooseAxisEdge(
        axis,
        depth,
        state.camera,
        width,
        height,
        centerX,
        centerY,
        probeStart,
        probeEnd,
        edges[axis],
      )
    }

    const order = items
      .map((item, index) => {
        const signs = item.axis == null ? null : edges[item.axis]

        if (item.axis != null && signs) {
          edgePoint(item.axis, item.fraction ?? 0.5, signs, depth, anchor)
        } else if (item.base) {
          anchor.set(item.base.x, item.base.y, item.base.z * depth)
        }
        anchor.project(state.camera)

        let screenX = (anchor.x * 0.5 + 0.5) * width
        let screenY = (-anchor.y * 0.5 + 0.5) * height
        let angle = 0

        if (item.axis != null && signs) {
          edgePoint(item.axis, 0, signs, depth, alongStart).project(state.camera)
          edgePoint(item.axis, 1, signs, depth, alongEnd).project(state.camera)

          const deltaX = (alongEnd.x - alongStart.x) * 0.5 * width
          const deltaY = -(alongEnd.y - alongStart.y) * 0.5 * height
          const length = Math.hypot(deltaX, deltaY) || 1
          // Perpendicular to the axis in screen space, pointing away from the cube.
          const awayX = -deltaY / length
          const awayY = deltaX / length
          const sign = awayX * (screenX - centerX) + awayY * (screenY - centerY) >= 0 ? 1 : -1
          const distance = item.screenOffset ?? 0

          screenX += awayX * sign * distance
          screenY += awayY * sign * distance

          if (item.kind === "axis") {
            const tilt = (Math.atan2(deltaY, deltaX) * 180) / Math.PI

            // Flip past vertical so the title never reads upside down.
            angle = tilt > 90 ? tilt - 180 : tilt < -90 ? tilt + 180 : tilt
          }
        }

        return {
          index,
          item,
          screenX,
          screenY,
          angle,
          // Points sort back-to-front; axis furniture always wins a slot, then a highlight. A title
          // is drawn whatever is under it, so a narrow frame puts all three down before any tick.
          rank:
            narrow && item.kind === "axis"
              ? -3
              : item.kind !== "point"
                ? -2
                : isHighlighted(item, highlight)
                  ? -1.5
                  : anchor.z,
          behind: anchor.z > 1,
        }
      })
      .toSorted((left, right) => left.rank - right.rank)

    for (const entry of order) {
      const node = nodes.current[entry.index]

      if (!node || (besidePoints && entry.item.kind === "point")) continue

      if (sizes.current[entry.index] == null) {
        if (entry.item.kind === "axis") fitTitle(node, entry.item.text, narrow ? width : Infinity)
        sizes.current[entry.index] = [node.offsetWidth, node.offsetHeight]
      }
      const [measuredWidth, measuredHeight] = sizes.current[entry.index] ?? [0, 0]
      // Exact rotated bounds, including shallow angles where long titles still grow vertically.
      const radians = (entry.angle * Math.PI) / 180
      const labelWidth =
        Math.abs(measuredWidth * Math.cos(radians)) + Math.abs(measuredHeight * Math.sin(radians))
      const labelHeight =
        Math.abs(measuredWidth * Math.sin(radians)) + Math.abs(measuredHeight * Math.cos(radians))
      const isNamed = isHighlighted(entry.item, highlight)
      if (entry.item.kind === "axis" || isNamed) {
        const inset = 6
        entry.screenX = clamp(entry.screenX, labelWidth / 2 + inset, width - labelWidth / 2 - inset)
        entry.screenY = clamp(
          entry.screenY,
          labelHeight / 2 + inset,
          height - labelHeight / 2 - inset,
        )
      }
      // A long tick keeps to the frame, over the cube's edge if need be, rather than lose a digit.
      if (narrow && entry.item.kind === "tick") {
        entry.screenX = clamp(entry.screenX, labelWidth / 2, width - labelWidth / 2)
      }
      const isActive = activeId != null && (entry.item.pointIds?.has(activeId) ?? false)
      const box = {
        left: entry.screenX - labelWidth / 2,
        right: entry.screenX + labelWidth / 2,
        top: entry.screenY - labelHeight / 2,
        bottom: entry.screenY + labelHeight / 2,
      }
      const offscreen =
        entry.behind || box.right < 0 || box.left > width || box.bottom < 0 || box.top > height
      const collides =
        entry.item.kind !== "axis" &&
        !isActive &&
        !isNamed &&
        placed.some((other) => boxesOverlap(box, other, LABEL_COLLISION_GAP))
      const visible = !offscreen && !collides
      const opacity = entry.item.fadeWithDepth ? depth : restingOpacity(entry.item, highlight)

      if (visible && narrow && entry.item.kind === "axis") {
        placed.push(
          ...titleBoxes(entry.screenX, entry.screenY, measuredWidth, measuredHeight, radians),
        )
      } else if (visible) placed.push(box)

      node.style.transform = `translate3d(${entry.screenX.toFixed(1)}px, ${entry.screenY.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${entry.angle.toFixed(2)}deg)`
      node.style.opacity = visible ? String(opacity) : "0"
      node.dataset.active = String(isActive)
    }

    if (!besidePoints) return
    // The still frame after the last turn, where every name gets another look for room.
    if (moving) invalidate()

    const spots = new Map(
      data.points.map((point): [string, LabelPosition] => {
        const position = positions[point.index]

        anchor.set(position.x, position.y, position.z * depth).project(state.camera)

        return [
          point.id,
          { x: (anchor.x * 0.5 + 0.5) * width, y: (-anchor.y * 0.5 + 0.5) * height },
        ]
      }),
    )
    const markerHalf = markerPixels(state.camera, height)
    const names = new Map(
      placeSeriesLabels(
        data,
        spots,
        {
          left: POINT_LABEL_INSET,
          top: POINT_LABEL_INSET,
          right: width - POINT_LABEL_INSET,
          bottom: height - POINT_LABEL_INSET,
        },
        () => markerHalf,
        {
          obstacles: placed,
          narrow: true,
          forced: (series) =>
            (highlight != null && isLit(series, highlight)) ||
            series.points.some((point) => point.id === activeId),
          held: held.current ?? undefined,
          moving: moving && held.current != null,
        },
      ).map((label) => [label.key, label]),
    )

    held.current = names
    for (const [index, item] of items.entries()) {
      const node = nodes.current[index]
      const label = item.series && names.get(item.series.key)

      if (!node || item.kind !== "point") continue
      node.style.opacity = label ? String(restingOpacity(item, highlight)) : "0"
      if (label) drawPlacedLabel(node, label)
    }
  })

  return null
}

/**
 * Pins the floating detail card beside the active point, matching the 2D chart's
 * popover. Written straight to the DOM so the card tracks the camera without a
 * React render per frame.
 */
function TooltipAnchor({
  card,
  data,
  positions,
  scene,
}: {
  card: React.RefObject<HTMLDivElement | null>
  data: PlotData
  positions: Array<THREE.Vector3>
  scene: React.RefObject<SceneRefs>
}) {
  const anchor = useMemo(() => new THREE.Vector3(), [])

  useFrame((state) => {
    const node = card.current

    if (!node) return

    const activeId = scene.current.activeId
    const index = activeId == null ? -1 : (data.pointById.get(activeId)?.index ?? -1)
    const position = index === -1 ? null : positions[index]

    if (!position) {
      node.style.opacity = "0"

      return
    }

    anchor.set(position.x, position.y, position.z * scene.current.depth)
    anchor.project(state.camera)

    const { width, height } = state.size
    const screenX = (anchor.x * 0.5 + 0.5) * width
    const screenY = (-anchor.y * 0.5 + 0.5) * height
    // Flips to the inside edge so the card never leaves the plot frame.
    const left = clamp(
      screenX +
        (screenX > width / 2 ? -(CHART_TOOLTIP_WIDTH + CHART_TOOLTIP_GAP) : CHART_TOOLTIP_GAP),
      8,
      Math.max(8, width - CHART_TOOLTIP_WIDTH - 8),
    )
    const top = clamp(screenY - TOOLTIP_RISE, 8, Math.max(8, height - TOOLTIP_SAFE_BOTTOM))

    node.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`
    node.style.opacity = anchor.z > 1 ? "0" : "1"
  })

  return null
}

function focusPoint(index: number) {
  document.querySelector<HTMLButtonElement>(`[data-plot-3d-point="${index}"]`)?.focus()
}

export function ComparisonChart3D({
  models,
  metrics,
  sources,
  phase = "instant",
  onExitComplete,
  getShareLink,
  logMetrics = [],
  examples,
  highlight: highlightedModel = null,
}: {
  models: Array<Model>
  metrics: Record<"x" | "y" | "z", Metric>
  sources: Record<"x" | "y" | "z", ProviderName | null>
  phase?: MorphPhase
  onExitComplete?: () => void
  /** The page's link to this exact comparison, for the share menu. */
  getShareLink?: () => string
  /** Metrics the link puts on a log scale; every other axis is linear. */
  logMetrics?: ReadonlyArray<Metric>
  examples?: ChartExamples
  /** Model id to emphasise, e.g. while its picker pill is hovered. */
  highlight?: string | null
}) {
  const info = useProvidersInfo()
  const reduceMotion = useReducedMotion()
  const { colors, resolve } = useThemeColors()
  const [paperGrid] = useSetting("paperGrid")
  const [activeId, setActiveId] = useState<string | null>(null)
  const [pinned, setPinned] = useState(false)
  const [preset, setPreset] = useState({ name: "Perspective", nonce: 0 })
  const [webgl, setWebgl] = useState<boolean | null>(null)
  const plotRef = useRef<HTMLDivElement>(null)
  const labelLayerRef = useRef<HTMLDivElement>(null)
  const frameReader = useRef<FrameReaderFn | null>(null)
  const labelNodes = useRef<Array<HTMLElement | null>>([])
  const tooltipCard = useRef<HTMLDivElement>(null)
  const leaveTimer = useRef<number | undefined>(undefined)
  const pinnedByHover = useRef(false)
  const controlsRef = useRef<PlotControls>(null)
  const { x: xSource, y: ySource, z: zSource } = sources
  const scaleOf = (metric: Metric): AxisScale => (logMetrics.includes(metric) ? "log" : "linear")
  const xScale = scaleOf(metrics.x)
  const yScale = scaleOf(metrics.y)
  const zScale = scaleOf(metrics.z)
  const data = useMemo(
    () =>
      buildPlotData(
        models,
        metrics,
        {
          x: isRatioMetric(metrics.x, xSource, info),
          y: isRatioMetric(metrics.y, ySource, info),
          z: isRatioMetric(metrics.z, zSource, info),
        },
        { x: xScale, y: yScale, z: zScale },
      ),
    [metrics, models, xSource, ySource, zSource, info, xScale, yScale, zScale],
  )
  // A selected model can lack one of the metrics; emphasising it would only dim the rest.
  const highlight = data.points.some((point) => point.model.model === highlightedModel)
    ? highlightedModel
    : null
  const startsFlat = phase === "in" && !reduceMotion
  const sceneRef = useRef<SceneRefs>({ depth: startsFlat ? 0 : 1, activeId: null })
  const positions = useMemo(
    () =>
      data.points.map(
        (point) =>
          new THREE.Vector3(
            unitToScene(point.unit.x),
            unitToScene(point.unit.y),
            unitToScene(point.unit.z),
          ),
      ),
    [data],
  )
  const optimal = useMemo(
    () => optimalRegion({ x: metrics.x, y: metrics.y, z: metrics.z }),
    [metrics.x, metrics.y, metrics.z],
  )
  const axisTickFractions = useMemo(() => {
    const fractions: Record<PlotAxis, Array<number>> = { x: [], y: [], z: [] }

    for (const axis of AXES) {
      const domain = data.domains[axis]
      const scale = data.scales[axis]

      fractions[axis] = metricTicks(data.metrics[axis], domain, TICK_TARGET, scale).map((value) =>
        unitPosition(value, domain, scale),
      )
    }

    return fractions
  }, [data])
  const labelItems = useMemo<Array<LabelItem>>(() => {
    const items: Array<LabelItem> = []

    for (const axis of AXES) {
      const metric = metrics[axis]
      const domain = data.domains[axis]
      const scale = data.scales[axis]
      const fadeWithDepth = axis === "z"

      items.push({
        key: `axis-${axis}`,
        text: metricAxisLabel(metric, sources[axis], info, scale),
        title: metricAxisTitle(metric, sources[axis], info),
        kind: "axis",
        axis,
        fraction: 0.5,
        fadeWithDepth,
        screenOffset: AXIS_TITLE_PIXELS,
      })

      for (const value of metricTicks(metric, domain, TICK_TARGET, scale)) {
        items.push({
          key: `tick-${axis}-${value}`,
          text: formatMetric(value, metric, sources[axis], info),
          kind: "tick",
          axis,
          fraction: unitPosition(value, domain, scale),
          fadeWithDepth,
          screenOffset: TICK_LABEL_PIXELS,
        })
      }
    }

    // One name per model, pinned to the same anchor effort the 2D chart labels.
    for (const label of buildSeriesLabels(data)) {
      const anchor = data.pointById.get(label.pointId)

      if (!anchor) continue

      items.push({
        key: `point-${label.key}`,
        text: label.name,
        effort: label.effort,
        color: label.color,
        kind: "point",
        base: positions[anchor.index].clone().setY(positions[anchor.index].y + 0.11),
        series: data.series.find((series) => series.key === label.key),
        pointIds: label.ids,
      })
    }

    return items
  }, [data, info, metrics, positions, sources])

  const activePoint = activeId == null ? null : (data.pointById.get(activeId) ?? null)
  const activeExamples =
    activePoint == null ? undefined : examples?.countByModel.get(activePoint.model.model)

  useEffect(() => setWebgl(supportsWebGL()), [])

  useEffect(() => {
    sceneRef.current.activeId = activeId
    invalidate()
  }, [activeId])

  useEffect(() => {
    invalidate()
  }, [colors])

  useEffect(
    () => () => {
      document.body.style.cursor = ""
    },
    [],
  )

  function hover(id: string | null) {
    if (pinned) return
    window.clearTimeout(leaveTimer.current)
    if (id == null && activeExamples != null) {
      leaveTimer.current = window.setTimeout(() => setActiveId(null), CARD_REACH_MS)
      return
    }
    setActiveId(id)
  }

  function pick(id: string) {
    pinnedByHover.current = false
    setActiveId(id)
    setPinned(examples != null && !(pinned && activeId === id))
  }

  function handlePointKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === "Escape" && pinned) {
      event.preventDefault()
      setPinned(false)
      return
    }

    const direction = ["ArrowRight", "ArrowDown"].includes(event.key)
      ? 1
      : ["ArrowLeft", "ArrowUp"].includes(event.key)
        ? -1
        : 0

    if (direction === 0) return

    event.preventDefault()
    focusPoint((index + direction + data.points.length) % data.points.length)
  }

  if (data.points.length === 0) {
    return (
      <DataState
        className={CHART_FRAME_CLASS}
        title="No models have values for all three selected metrics"
      />
    )
  }

  return (
    <div className={CHART_LOADED_FRAME_CLASS} data-chart-frame="loaded">
      <div className={CHART_TOOLBAR_CLASS}>
        {/* One quiet track with only the current view filled, so the control recedes
            behind the plot instead of reading as three separate buttons. */}
        <div className={cn(CHART_TOOLBAR_CONTROLS_CLASS, "gap-0.5")}>
          {Object.keys(VIEW_PRESETS).map((label) => (
            <Button
              key={label}
              size="sm"
              variant="ghost"
              aria-pressed={preset.name === label}
              onClick={() => setPreset((current) => ({ name: label, nonce: current.nonce + 1 }))}
              className={cn(
                // On a phone they join the toolbar's line, so they take its buttons' weight.
                "px-2 font-normal max-sm:font-medium",
                preset.name === label ? "bg-muted text-foreground" : "text-muted-foreground",
              )}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className={CHART_TOOLBAR_ACTIONS_CLASS}>
          {examples ? (
            <Link
              to="/examples"
              search={examples.search}
              aria-label="Examples of these models"
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                CHART_TOOLBAR_BUTTON_CLASS,
              )}
            >
              <RiChatQuoteLine aria-hidden="true" />
              Examples
            </Link>
          ) : null}
          <ChartImportButton />
          <ChartShareMenu
            data={data}
            sources={sources}
            getLink={getShareLink}
            renderPlot={(scale) => {
              if (!plotRef.current || !frameReader.current) throw new Error("3D chart is not ready")

              return glPlotImage(plotRef.current, frameReader.current, labelLayerRef.current, scale)
            }}
          />
        </div>
      </div>
      <p className="text-muted-foreground text-control pointer-events-none absolute right-3 bottom-3 z-20 hidden items-center gap-1.5 lg:flex">
        <RiDragMove2Line aria-hidden="true" className="size-3.5" />
        Drag to rotate · scroll to zoom
      </p>
      <div className="sr-only" role="group" aria-label="Chart points">
        {data.points.map((point) => (
          <button
            key={point.id}
            type="button"
            tabIndex={point.index === 0 ? 0 : -1}
            data-plot-3d-point={point.index}
            aria-label={`${point.label}, ${AXES.map((axis) => `${metricPresentation(metrics[axis], sources[axis], info).label} ${formatMetric(point.values[axis], metrics[axis], sources[axis], info)}`).join(", ")}`}
            onFocus={() => {
              setActiveId(point.id)
              setPinned(false)
            }}
            onClick={() => pick(point.id)}
            onKeyDown={(event) => handlePointKeyDown(event, point.index)}
          >
            {point.label}
          </button>
        ))}
      </div>

      {/* A finger dragged up or down scrolls the page and one dragged across turns the cube. The
          orbit controls set `touch-action: none` inline, which would trap the page. */}
      <div
        ref={plotRef}
        className={cn(CHART_PLOT_CLASS, "w-full touch-pan-y select-none **:touch-pan-y!")}
      >
        {webgl === false ? (
          <div className="text-muted-foreground text-field absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center">
            <p>3D rendering is unavailable on this device.</p>
            <dl className="text-control max-h-64 w-full max-w-md overflow-y-auto text-left">
              {data.points.map((point) => (
                <div
                  key={point.id}
                  className="border-border flex justify-between gap-4 border-b py-1.5"
                >
                  <dt className="truncate">{point.label}</dt>
                  <dd className="shrink-0 tabular-nums">
                    {AXES.map((axis) =>
                      formatMetric(point.values[axis], metrics[axis], sources[axis], info),
                    ).join(" · ")}
                  </dd>
                </div>
              ))}
            </dl>
            <p>Removing the Z axis returns the full 2D chart.</p>
          </div>
        ) : null}

        {webgl ? (
          <>
            <Canvas
              frameloop="demand"
              dpr={[1, 2]}
              gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
              camera={{
                fov: PLOT_CAMERA_FOV,
                near: 0.1,
                far: 60,
                position: viewPosition(startsFlat ? MORPH_VIEW : ORBIT_VIEW).toArray(),
              }}
              // Laid over the plot box rather than sized by percentage: the box's height
              // comes from the page's flex column, which a percentage can't resolve against.
              style={{ position: "absolute", inset: 0 }}
              className="cursor-grab active:cursor-grabbing"
              role="img"
              aria-label={describePlot(data)}
              onPointerMissed={() => {
                setActiveId(null)
                setPinned(false)
              }}
            >
              <PlotFrame
                borderColor={colors.border}
                gridColor={colors.border}
                rulingColor={colors.mutedForeground}
                gridFractions={axisTickFractions}
                paper={paperGrid}
                scene={sceneRef}
              />
              {optimal ? (
                <OptimalZone region={optimal} color={colors.success} scene={sceneRef} />
              ) : null}
              <PlotPoints
                data={data}
                highlight={highlight}
                positions={positions}
                haloColor={colors.ring}
                resolveColor={resolve}
                scene={sceneRef}
                onHover={hover}
                onPick={pick}
              />
              <LabelProjector
                data={data}
                highlight={highlight}
                items={labelItems}
                nodes={labelNodes}
                positions={positions}
                scene={sceneRef}
              />
              <TooltipAnchor
                card={tooltipCard}
                data={data}
                positions={positions}
                scene={sceneRef}
              />
              <CameraDirector
                controls={controlsRef}
                onExitComplete={onExitComplete}
                phase={phase}
                preset={preset}
                reduceMotion={reduceMotion}
                scene={sceneRef}
              />
              <FrameReader reader={frameReader} />
              <OrbitControls
                ref={controlsRef}
                makeDefault
                enablePan={false}
                enableDamping
                dampingFactor={0.08}
                rotateSpeed={0.65}
                zoomSpeed={0.6}
                minDistance={2.4}
                maxDistance={9}
                minPolarAngle={0.08}
                maxPolarAngle={Math.PI - 0.08}
              />
            </Canvas>

            <div
              ref={labelLayerRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 overflow-hidden"
            >
              {labelItems.map((item, index) => (
                <div
                  key={item.key}
                  title={item.title}
                  ref={(node) => {
                    labelNodes.current[index] = node
                  }}
                  className={`absolute top-0 left-0 text-center whitespace-nowrap opacity-0 will-change-transform ${
                    item.kind === "point"
                      ? "font-semibold"
                      : item.kind === "axis"
                        ? // Hovering shows its full name; under a finger it would only stop a swipe.
                          "text-muted-foreground font-medium pointer-fine:pointer-events-auto"
                        : "text-muted-foreground font-mono tabular-nums"
                  }`}
                  style={{
                    color: item.color,
                    fontSize: chartFontRem(LABEL_SIZES[item.kind]),
                    textShadow: `0 0 3px ${colors.background}, 0 0 3px ${colors.background}, 0 0 6px ${colors.background}`,
                  }}
                >
                  {item.text}
                  {item.kind === "point" ? (
                    <span
                      className="text-muted-foreground block font-medium tracking-wide"
                      style={{ fontSize: chartFontRem(LABEL_EFFORT_SIZE) }}
                    >
                      {item.effort}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>

            <div
              ref={tooltipCard}
              role={pinned ? "dialog" : undefined}
              aria-label={pinned ? activePoint?.label : undefined}
              inert={!pinned && activeExamples == null}
              onKeyDown={(event) => {
                if (event.key === "Escape" && activePoint) focusPoint(activePoint.index)
              }}
              onPointerEnter={(event) => {
                if (event.pointerType !== "mouse" || pinned || activeExamples == null) return
                window.clearTimeout(leaveTimer.current)
                pinnedByHover.current = true
                setPinned(true)
              }}
              onPointerLeave={() => {
                if (!pinned || !pinnedByHover.current) return
                pinnedByHover.current = false
                setPinned(false)
                setActiveId(null)
              }}
              className={cn(
                "absolute top-0 left-0 opacity-0 will-change-transform",
                CHART_TOOLTIP_CLASS,
                (pinned || activeExamples != null) && "pointer-events-auto",
              )}
              style={{ width: CHART_TOOLTIP_WIDTH }}
            >
              {activePoint ? (
                <PointDetails
                  axes={data.axes}
                  metrics={data.metrics}
                  point={activePoint}
                  examples={activeExamples}
                />
              ) : null}
            </div>
          </>
        ) : null}
      </div>

      <p aria-live="polite" className="sr-only">
        {activePoint ? `${activePoint.label} selected` : ""}
      </p>
    </div>
  )
}
