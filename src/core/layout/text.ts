/**
 * Text size as bpmn-js draws it (Arial, 11 px for external labels, 12 px in
 * tasks). Width per letter class instead of one average: names of systems
 * ("ProjectPowerPack") and German compounds ("Genehmigungsprozess") are long
 * single words that bpmn-js breaks in the middle when the box is too narrow.
 */
const EM: Array<[RegExp, number]> = [
  [/[mwMW@%]/, 0.86],
  [/[A-ZÄÖÜ]/, 0.7],
  [/[iljtfrI.,:;'!|()\[\]]/, 0.3],
  [/\s/, 0.28],
  [/[0-9]/, 0.56],
];
const SAFETY = 1.08;

export function textWidth(s: string, fontSize: number): number {
  let em = 0;
  for (const ch of s) em += EM.find(([re]) => re.test(ch))?.[1] ?? 0.55;
  return Math.ceil(em * fontSize * SAFETY);
}

/** Widest single word: a box narrower than this breaks the word. */
export function longestWordWidth(s: string, fontSize: number): number {
  return Math.max(0, ...s.split(/\s+/).filter(Boolean).map((w) => textWidth(w, fontSize)));
}

/** Greedy word wrap into maxWidth (words are never split); the widest line and the line count. */
export function wrapText(s: string, maxWidth: number, fontSize: number): { width: number; lines: number } {
  const words = s.split(/\s+/).filter(Boolean);
  if (!words.length) return { width: 0, lines: 0 };
  const space = textWidth(" ", fontSize);
  let lines = 1;
  let line = 0;
  let widest = 0;
  for (const w of words) {
    const ww = textWidth(w, fontSize);
    if (line > 0 && line + space + ww > maxWidth) {
      widest = Math.max(widest, line);
      lines++;
      line = ww;
    } else line = line ? line + space + ww : ww;
  }
  return { width: Math.max(widest, line), lines };
}

/** External label (events, gateways, data stores): about 100 px wide, wider for one long word. */
export function externalLabelSize(name: string): { w: number; h: number } {
  const max = Math.min(180, Math.max(100, longestWordWidth(name, 11) + 6));
  const { width, lines } = wrapText(name, max - 6, 11);
  return { w: Math.max(40, Math.round(width + 6)), h: 14 * Math.max(1, lines) + 4 };
}
