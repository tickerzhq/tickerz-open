// Renders cli/demo/tickerz.svg: a terminal running `npx tickerz mints`, typed then answered, from the CLI's own
// output on the record saved beside this file (MINTS as the API served it on Dec 2 2026). No network.
// Run after `npm run build` in cli/node:  node cli/demo/render.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { ANSI, renderIndex } from "../node/dist/core.js";

const here = new URL(".", import.meta.url);
const ix = JSON.parse(readFileSync(new URL("mints-2026-12-02.json", here), "utf8"));
const lines = renderIndex(ix, "mints", ANSI);

const INK = { bg: "#060E0F", line: "#304143", text: "#EAF2F1", mute: "#839797", brand: "#41D3CE" };
const COLORS = { "1;38;2;65;211;206": INK.brand, "38;2;131;151;151": INK.mute, "38;2;152;227;107": "#98E36B", "38;2;253;115;109": "#FD736D", "1": INK.text };
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One output line, its ANSI runs turned into coloured tspans. */
function spans(line) {
  let out = "";
  const re = /\x1b\[([0-9;]+)m(.*?)\x1b\[0m/g;
  let last = 0, m;
  while ((m = re.exec(line))) {
    if (m.index > last) out += esc(line.slice(last, m.index));
    const bold = m[1].startsWith("1");
    out += `<tspan fill="${COLORS[m[1]] ?? INK.text}"${bold ? ' font-weight="600"' : ""}>${esc(m[2])}</tspan>`;
    last = re.lastIndex;
  }
  return out + esc(line.slice(last));
}

const CMD = "npx tickerz mints";
const W = 600, LH = 22, TOP = 64, PAD = 24;
const H = TOP + (lines.length + 2) * LH + PAD;
const TYPE = 0.06, START = 0.6, ANSWER = START + CMD.length * TYPE + 0.5;

let body = `<text x="${PAD}" y="${TOP}"><tspan fill="${INK.brand}">$ </tspan>`;
[...CMD].forEach((ch, i) => { body += `<tspan class="t" style="animation-delay:${(START + i * TYPE).toFixed(2)}s">${esc(ch)}</tspan>`; });
body += `</text>`;
lines.forEach((l, i) => {
  body += `<text class="t" style="animation-delay:${(ANSWER + i * 0.05).toFixed(2)}s" x="${PAD}" y="${TOP + (i + 1.5) * LH}">${spans(l)}</text>`;
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="A terminal running npx tickerz mints">
<title>npx tickerz mints</title>
<style>
.t{opacity:0;animation:in .01s linear forwards}
@keyframes in{to{opacity:1}}
@media (prefers-reduced-motion:reduce){.t{animation:none;opacity:1}}
text{font-family:'Geist Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px;fill:${INK.text};white-space:pre}
</style>
<rect width="${W}" height="${H}" rx="10" fill="${INK.bg}"/>
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="10" fill="none" stroke="${INK.line}"/>
<circle cx="22" cy="20" r="5" fill="${INK.line}"/><circle cx="40" cy="20" r="5" fill="${INK.line}"/><circle cx="58" cy="20" r="5" fill="${INK.line}"/>
<text x="${W / 2}" y="24" text-anchor="middle" style="font-size:12px;fill:${INK.mute}">tickerz</text>
${body}
</svg>
`;
writeFileSync(new URL("tickerz.svg", here), svg);
console.log(`wrote cli/demo/tickerz.svg, ${lines.length} lines`);
