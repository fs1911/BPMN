import TextUtil from "diagram-js/lib/util/Text";
import { longestWordWidth } from "@core/layout/text";

/**
 * bpmn-js wraps every external label (events, gateways, data stores) at a
 * fixed 90 px and then breaks words that are longer — "ProjectPowerPac|k".
 * This module widens the wrap width of a label to its longest word, so words
 * are never split; short labels keep the usual 90 px. The layout reserves the
 * same width (src/core/layout/text.ts).
 */

const DEFAULT = 90;

type Style = Record<string, string | number> & {
  fontFamily?: string;
  fontSize?: number | string;
  fontWeight?: string;
};
interface TextRendererLike {
  createText(text: string, options?: { box?: { width: number; height?: number; x?: number; y?: number } } & Record<string, unknown>): SVGElement;
  getExternalLabelBounds(bounds: { x: number; y: number; width: number; height: number }, text: string): { x: number; y: number; width: number; height: number };
  getExternalStyle(): Style;
}

function WideLabels(textRenderer: TextRendererLike) {
  const style = textRenderer.getExternalStyle();
  const size = parseInt(String(style.fontSize ?? 11), 10);
  const ctx = typeof document !== "undefined" ? document.createElement("canvas").getContext?.("2d") : null;
  const wordWidth = (text: string) => {
    if (!ctx) return longestWordWidth(text, size);
    ctx.font = `${style.fontWeight ?? "normal"} ${size}px ${style.fontFamily ?? "Arial, sans-serif"}`;
    return Math.max(0, ...text.split(/\s+/).map((w) => ctx.measureText(w).width));
  };
  const wrapWidth = (text: string) => Math.max(DEFAULT, Math.ceil(wordWidth(text)) + 6);

  const create = textRenderer.createText.bind(textRenderer);
  textRenderer.createText = (text, options = {}) =>
    options.box?.width === DEFAULT && text ? create(text, { ...options, box: { ...options.box, width: wrapWidth(text) } }) : create(text, options);

  const util = new TextUtil({ style });
  textRenderer.getExternalLabelBounds = (bounds, text) => {
    const d = util.getDimensions(text, { box: { width: wrapWidth(text), height: 30 }, style });
    return {
      x: Math.round(bounds.x + bounds.width / 2 - d.width / 2),
      y: Math.round(bounds.y),
      width: Math.ceil(d.width),
      height: Math.ceil(d.height),
    };
  };
}
WideLabels.$inject = ["textRenderer"];

export const wideLabelsModule = { __init__: ["wideLabels"], wideLabels: ["type", WideLabels] };
