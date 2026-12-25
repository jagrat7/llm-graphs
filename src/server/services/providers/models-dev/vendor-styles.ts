import bosonAiLogo from "./logos/boson-ai.svg?raw"
import cofeAiLogo from "./logos/cofe-ai.svg?raw"
import deepslateLogo from "./logos/deepslate.svg?raw"
import kraftonLogo from "./logos/krafton.svg?raw"
import kyutaiLogo from "./logos/kyutai.svg?raw"
import phonicLogo from "./logos/phonic.svg?raw"
import vitaMllmLogo from "./logos/vita-mllm.svg?raw"
import ai2Logo from "./logos/ai2.svg?raw"
import amazonLogo from "./logos/amazon.svg?raw"
import antGroupLogo from "./logos/ant-group.svg?raw"
import baaiLogo from "./logos/baai.svg?raw"
import baiduLogo from "./logos/baidu.svg?raw"
import blackForestLabsLogo from "./logos/black-forest-labs.svg?raw"
import bytedanceLogo from "./logos/bytedance.svg?raw"
import ibmLogo from "./logos/ibm.svg?raw"
import inceptionLogo from "./logos/inception.svg?raw"
import lgLogo from "./logos/lg.svg?raw"
import liquidLogo from "./logos/liquid.svg?raw"
import meituanLogo from "./logos/meituan.svg?raw"
import microsoftLogo from "./logos/microsoft.svg?raw"
import servicenowLogo from "./logos/servicenow.svg?raw"
import stepfunLogo from "./logos/stepfun.svg?raw"
import upstageLogo from "./logos/upstage.svg?raw"
import heygenLogo from "./logos/heygen.svg?raw"
import klingLogo from "./logos/kling.svg?raw"
import kreaLogo from "./logos/krea.svg?raw"
import lightricksLogo from "./logos/lightricks.svg?raw"
import lumaLogo from "./logos/luma.svg?raw"
import midjourneyLogo from "./logos/midjourney.svg?raw"
import pikaLogo from "./logos/pika.svg?raw"
import runwayLogo from "./logos/runway.svg?raw"
import viduLogo from "./logos/vidu.svg?raw"
import claudeLogo from "./logos/claude.svg?raw"
import cartesiaLogo from "./logos/cartesia.svg?raw"
import deepgramLogo from "./logos/deepgram.svg?raw"
import elevenlabsLogo from "./logos/elevenlabs.svg?raw"
import hexgradLogo from "./logos/hexgrad.svg?raw"
import hithinkLogo from "./logos/hithink.svg?raw"
import humeLogo from "./logos/hume-ai.svg?raw"
import inworldLogo from "./logos/inworld-ai.svg?raw"
import kalpaLogo from "./logos/kalpa.svg?raw"
import mayaResearchLogo from "./logos/maya-research.svg?raw"
import murfLogo from "./logos/murf-ai.svg?raw"
import resembleLogo from "./logos/resemble-ai.svg?raw"
import rumikLogo from "./logos/rumik.svg?raw"
import smallestLogo from "./logos/smallest-ai.svg?raw"
import assemblyaiLogo from "./logos/assemblyai.svg?raw"
import chinaTelecomLogo from "./logos/china-telecom.svg?raw"
import gladiaLogo from "./logos/gladia.svg?raw"
import gradiumLogo from "./logos/gradium.svg?raw"
import modulateLogo from "./logos/modulate.svg?raw"
import reson8Logo from "./logos/reson8.svg?raw"
import revLogo from "./logos/rev-ai.svg?raw"
import sonioxLogo from "./logos/soniox.svg?raw"
import speechmaticsLogo from "./logos/speechmatics.svg?raw"
import zoomLogo from "./logos/zoom.svg?raw"

export type VendorStyle = {
  /**
   * The brand colour. Only its hue is used: the theme keeps lightness and chroma, so the lines
   * read in both modes. The vendor's models sit on close hues around it. Black, white or grey
   * draws in the theme's ink instead (white in dark mode, near-black in light), its models
   * stepping toward grey.
   */
  color?: string
  /**
   * For a black-and-white brand, the colour its ink is faintly tinted toward, so two such brands
   * tell apart. Only its hue is used. Left out, the tint takes the slug's hashed hue.
   */
  tint?: string
  /** SVG markup, imported with `?raw`. Drawn as a one-colour mask, so only its shape shows. */
  logo?: string
}

/**
 * Brand colours and logos, keyed by vendor slug. Colours are the brands' own, from svgl and
 * theSVG; logos are theSVG's marks where models.dev has none (Amazon's smile and LG's face are
 * cropped out of their lockups, inclusionAI takes its parent Ant Group's mark); Anthropic and Alibaba take their model's colour (Claude, Qwen). The white brands' tints
 * are OpenAI's old ChatGPT green, a warm gold for xAI and Kimi's blue for Moonshot. A vendor left out
 * keeps the hue hashed from its slug and its models.dev logo. Video labs take theSVG's marks, Runway's
 * lifted off its black tile and HeyGen's traced from the petals in its PNG lockup; Kling, Vidu and
 * HeyGen take their logos' colours, and Luma its gradient's violet as a tint; Midjourney takes
 * svgl's sailboat in ink, and Krea theSVG's mark in ink. Speech labs take
 * svgl's Hume mark, theSVG's ElevenLabs and Deepgram, and otherwise their own sites' icons:
 * Cartesia's and Maya Research's glyphs lifted off their favicon tiles, and traced from raster
 * the marks of Inworld, Resemble (its waveform), Smallest.ai, Murf, Rumik, Kalpa, HiThink (the
 * cards of its RoyalFlush brand) and hexgrad (its Hugging Face avatar, for Kokoro). Transcription
 * labs take theSVG's AssemblyAI, Gladia's site mark off its tile, Gradium's site monogram, and
 * Artificial Analysis's Soniox,
 * Modulate and Reson8; Rev, Speechmatics, Zoom and TeleAI (China Telecom) are traced to one colour.
 * Their colours come from each mark's own file. Voice-agent labs take their own sites' marks,
 * Kyutai's cut from its wordmark, and Deepslate's, Cofe AI's and VITA-MLLM's traced from their
 * raster icons; Ant Group's own slug takes the mark inclusionAI already uses.
 */
export const VENDOR_STYLES: Readonly<Record<string, VendorStyle>> = {
  anthropic: { color: "#D97757", logo: claudeLogo },
  openai: { color: "#FFFFFF", tint: "#10A37F" },
  xai: { color: "#FFFFFF", tint: "#E8B04A" },
  moonshotai: { color: "#FFFFFF", tint: "#1783FF" },
  google: { color: "#4285F4" },
  alibaba: { color: "#615CED" },
  mistral: { color: "#FA520F" },
  deepseek: { color: "#4D6BFE" },
  meta: { color: "#0467DF" },
  nvidia: { color: "#76B900" },
  zhipuai: { color: "#3859FF" },
  ibm: { color: "#1F70C1", logo: ibmLogo },
  amazon: { color: "#FF9900", logo: amazonLogo },
  cohere: { color: "#39594D" },
  tencent: { color: "#0052D9" },
  microsoft: { color: "#00A4EF", logo: microsoftLogo },
  "allen-institute-for-ai": { color: "#F0529C", logo: ai2Logo },
  allenai: { color: "#F0529C", logo: ai2Logo },
  ai2: { color: "#F0529C" },
  xiaomi: { color: "#FF6900" },
  minimax: { color: "#E73562" },
  upstage: { color: "#908AF9", logo: upstageLogo },
  stepfun: { color: "#005AFF", logo: stepfunLogo },
  baidu: { color: "#2932E1", logo: baiduLogo },
  "lg-ai-research": { color: "#A50034", logo: lgLogo },
  perplexity: { color: "#20808D" },
  "bytedance-seed": { color: "#3C8CFF", logo: bytedanceLogo },
  liquid: { logo: liquidLogo },
  meituan: { logo: meituanLogo },
  inception: { logo: inceptionLogo },
  inclusionai: { logo: antGroupLogo },
  baai: { logo: baaiLogo },
  servicenow: { logo: servicenowLogo },
  "black-forest-labs": { logo: blackForestLabsLogo },
  kling: { color: "#0DF35E", logo: klingLogo },
  "luma-ai": { color: "#FFFFFF", tint: "#A78DFF", logo: lumaLogo },
  pika: { color: "#FFFFFF", logo: pikaLogo },
  midjourney: { color: "#FFFFFF", logo: midjourneyLogo },
  krea: { color: "#FFFFFF", logo: kreaLogo },
  lightricks: { color: "#FFFFFF", logo: lightricksLogo },
  runway: { color: "#FFFFFF", logo: runwayLogo },
  vidu: { color: "#22D5FF", logo: viduLogo },
  heygen: { color: "#7559FF", logo: heygenLogo },
  cartesia: { color: "#309D4B", logo: cartesiaLogo },
  deepgram: { color: "#E042FF", logo: deepgramLogo },
  elevenlabs: { color: "#FFFFFF", logo: elevenlabsLogo },
  hexgrad: { color: "#FFFFFF", logo: hexgradLogo },
  hithink: { color: "#FF4A58", logo: hithinkLogo },
  "hume-ai": { color: "#D54BDC", logo: humeLogo },
  "inworld-ai": { color: "#FFFFFF", logo: inworldLogo },
  kalpa: { color: "#C13B2A", logo: kalpaLogo },
  "maya-research": { color: "#3FA80E", logo: mayaResearchLogo },
  "murf-ai": { color: "#BC41D2", logo: murfLogo },
  "resemble-ai": { color: "#58D3AE", logo: resembleLogo },
  rumik: { color: "#FFFFFF", logo: rumikLogo },
  "smallest-ai": { color: "#06443D", logo: smallestLogo },
  assemblyai: { color: "#2545D3", logo: assemblyaiLogo },
  speechmatics: { color: "#0D3C48", logo: speechmaticsLogo },
  "rev-ai": { logo: revLogo },
  gladia: { logo: gladiaLogo },
  soniox: { color: "#263971", logo: sonioxLogo },
  modulate: { color: "#FA3D4B", logo: modulateLogo },
  reson8: { color: "#476CFF", logo: reson8Logo },
  "china-telecom-ai": { color: "#00479D", logo: chinaTelecomLogo },
  zoom: { color: "#0B5CFF", logo: zoomLogo },
  gradium: { logo: gradiumLogo },
  // Artificial Analysis names the lab "Inworld"; DesignArena's slug is inworld-ai.
  inworld: { color: "#FFFFFF", logo: inworldLogo },
  "ant-group": { logo: antGroupLogo },
  kyutai: { color: "#39F2AE", logo: kyutaiLogo },
  phonic: { color: "#FE531D", logo: phonicLogo },
  "boson-ai": { color: "#17B726", logo: bosonAiLogo },
  deepslate: { color: "#FFFFFF", logo: deepslateLogo },
  krafton: { color: "#F14038", logo: kraftonLogo },
  "cofe-ai": { color: "#D69D15", logo: cofeAiLogo },
  "vita-mllm": { color: "#EDA239", logo: vitaMllmLogo },
}
