// Draws the profile's SVGs in the Hairline style: the header figure, the stats, the
// contribution calendar as an isometric city, and the languages. Each comes in a light
// and a dark file, which the README picks between with <picture>.
//
// Run by .github/workflows/profile.yml every day. Locally:
//   GITHUB_TOKEN=$(gh auth token) node scripts/build.mjs
// No dependencies: Node 20+ for fetch.

import { mkdirSync, writeFileSync } from "node:fs";

const LOGIN = "manju1807";
const OUT = new URL("../assets/", import.meta.url);
const TOKEN = process.env.PROFILE_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_TOKEN;

const FONT = `-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif`;
const MONO = `ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace`;
// Phones get their own layout of each card, 340 wide: GitHub's phone page leaves about 294px for
// an image, so a phone shows it at nearly its real size.
const W_NARROW = 340;

// The Hairline palette, with the plate set to GitHub's own background so plates hide what is behind them.
// Each card takes one accent, as each figure does on the portfolio, from the portfolio's own palette.
const THEMES = {
  light: {
    plate: "#ffffff", hi: "#1f2328", edge: "#a4a4ac", mid: "#c3c3c9", lo: "#e0e0e4", text: "#1f2328", muted: "#656d76",
    acc: { header: "#3d63dd", stats: "#0e7f86", city: "#1d8656", langs: "#c9561c", bring: "#c23f6c", work: "#1f7fb8" },
  },
  dark: {
    plate: "#0d1117", hi: "#d0d6e0", edge: "#5b5d64", mid: "#3e3e44", lo: "#29292d", text: "#e6edf3", muted: "#9198a1",
    acc: { header: "#93a9ff", stats: "#5fd0d6", city: "#62d6a2", langs: "#ffa06b", bring: "#f48fb3", work: "#7cc4f5" },
  },
};
// Mixes two #rrggbb colours: 0 gives a, 1 gives b.
const mix = (a, b, k) =>
  "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(b.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("");
const EASE = "0.32 0.72 0 1"; // Hairline's lift curve
const EASE_CSS = "cubic-bezier(.32,.72,0,1)";

// ── Geometry: the Hairline kernel's camera and solids ─────────────────────────────

const r1 = (n) => Math.round(n * 10) / 10;
const pt = (p) => `${r1(p[0])} ${r1(p[1])}`;
const poly = (pts) => "M" + pts.map(pt).join("L") + "Z";
const open = (pts) => (pts.length < 2 ? "" : "M" + pts.map(pt).join("L"));
const seg = (a, b) => `M${pt(a)}L${pt(b)}`;
const rad = (d) => (d * Math.PI) / 180;

const Cam = (azDeg, k, S) => ({ az: rad(azDeg), k, S, ox: 0, oy: 0 });
function proj(C) {
  const c = Math.cos(C.az), s = Math.sin(C.az), zf = Math.sqrt(1 - C.k * C.k);
  return (x, y, z) => {
    const X = x * c - y * s, Y = x * s + y * c;
    return [C.ox + C.S * X, C.oy + C.S * (Y * C.k - z * zf)];
  };
}
function bounds(C, pts) {
  const P = proj({ ...C, ox: 0, oy: 0 });
  let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
  for (const p of pts) {
    const q = P(...p);
    a = Math.min(a, q[0]); b = Math.max(b, q[0]); c = Math.min(c, q[1]); d = Math.max(d, q[1]);
  }
  return { a, b, c, d, w: b - a, h: d - c };
}
function fit(C, pts, cx, cy) {
  const { a, b, c, d } = bounds(C, pts);
  C.ox = cx - (a + b) / 2;
  C.oy = cy - (c + d) / 2;
}
function rrect(u0, v0, u1, v1, r, n = 4) {
  r = Math.max(0, Math.min(r, (u1 - u0) / 2, (v1 - v0) / 2));
  const out = [];
  for (const [cu, cv, a0] of [[u1 - r, v1 - r, 0], [u0 + r, v1 - r, 90], [u0 + r, v0 + r, 180], [u1 - r, v0 + r, 270]])
    for (let k = 0; k <= n; k++) {
      const a = rad(a0 + (90 * k) / n), ca = Math.cos(a), sa = Math.sin(a);
      out.push({ u: cu + r * ca, v: cv + r * sa, nu: ca, nv: sa });
    }
  return out;
}
const rings = (x0, y0, x1, y1, r, b) => [rrect(x0, y0, x1, y1, r), rrect(x0 + b, y0 + b, x1 - b, y1 - b, Math.max(0.3, r - b))];
const ringAt = (P, ring, z) => ring.map((q) => P(q.u, q.v, z));
const facing = (C) => {
  const s = Math.sin(C.az), c = Math.cos(C.az);
  return (q) => q.nu * s + q.nv * c >= -1e-6;
};
function run(ring, keep) {
  const n = ring.length;
  let s = -1;
  for (let i = 0; i < n; i++) if (keep(ring[i]) && !keep(ring[(i + n - 1) % n])) { s = i; break; }
  if (s < 0) return keep(ring[0]) ? ring.slice() : [];
  const out = [];
  for (let k = 0; k < n && keep(ring[(s + k) % n]); k++) out.push(ring[(s + k) % n]);
  return out;
}
function extremes(P, ring) {
  const pr = ring.map((q) => P(q.u, q.v, 0));
  let a = 0, b = 0, c = 0;
  pr.forEach((p, k) => {
    if (p[0] < pr[a][0]) a = k;
    if (p[0] > pr[b][0]) b = k;
    if (p[1] > pr[c][1]) c = k;
  });
  return [ring[a], ring[b], ring[c]];
}
// A standing solid's outline: the front of its foot and the back of its lid. Unlike a convex
// hull, it keeps the same points at any height, so SMIL can tween it from flat to tall.
function solid(P, front, ring, inner, z0, z1) {
  const f = run(ring, front), b = run(ring, (q) => !front(q));
  return {
    sil: poly(ringAt(P, f, z0).concat(ringAt(P, b, z1))),
    crease: inner ? open(ringAt(P, run(inner, front), z1)) : "",
  };
}

// ── SVG helpers ───────────────────────────────────────────────────────────────────

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (n) => n.toLocaleString("en-US");
const day = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function svg(w, h, title, t, css, body, acc = t.hi) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<style>
text{font-family:${FONT};fill:${t.text}}
.mono{font-family:${MONO};fill:${t.muted};letter-spacing:.08em}
.muted{fill:${t.muted}}
path,ellipse{fill:${t.plate};stroke-width:1;vector-effect:non-scaling-stroke;stroke-linejoin:round;stroke-linecap:round}
.nf{fill:none}.lo{stroke:${t.lo}}.mid{stroke:${t.mid}}.edge{stroke:${t.edge}}.hi{stroke:${t.hi}}
.dash{fill:none;stroke:${t.mid};stroke-dasharray:1 3}
.rule{stroke:${t.lo};fill:none}
.dot{stroke:none;fill:${t.hi}}.dot.m{fill:${t.edge}}
.acc{stroke:${acc}}.accf{fill:${acc}}text.accf{fill:${acc}}
.draw{stroke-dasharray:1;stroke-dashoffset:1;animation:draw 1s ${EASE_CSS} both}
@keyframes draw{to{stroke-dashoffset:0}}
.up{animation:up .9s ${EASE_CSS} both}
@keyframes up{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.fade{animation:fade 1.2s ${EASE_CSS} both}
@keyframes fade{from{opacity:0}to{opacity:1}}
.still{display:none}
${css}
@media (prefers-reduced-motion:reduce){*{animation:none!important}.moving{display:none}.still{display:inline}}
</style>
${body}
</svg>
`;
}

// ── The header: Hairline's "stack" figure, breathing ─────────────────────────────

function header(t, narrow = false) {
  // The figure's own constants, from the portfolio's stack.js.
  const W = 132, D = 96, T = 5, TU = 3, DR = 14, DH = 15, LEAD = 8, GHI = 54;
  const DRUMS = [30, 66, 102];
  const ZMAX = T + GHI + T + GHI + LEAD + TU;
  const C = Cam(45, 0.5, 1.38);
  fit(C, [[0, 0, 0], [W, D, 0], [W, 0, 0], [0, D, 0], [0, 0, ZMAX], [W, 0, ZMAX], [0, D, ZMAX]], 200, 166);
  const P = proj(C), front = facing(C), lift = C.S * Math.sqrt(1 - C.k * C.k);
  const [pr, pi] = rings(0, 0, W, D, 9, 1.8);
  const ex = extremes(P, pr);
  const zs = (g1) => { const za = T + g1; return [za, za + T + g1 + LEAD]; };

  // One loop, 10s: rest, open with the interface lit, close a step at a time down to the
  // database, and rest again with the window's first light on.
  const DUR = 10;
  const KEYS = [
    [0, 30, -1], [0.12, 30, -1], [0.26, 50, 2], [0.38, 50, 2], [0.48, 42, 1],
    [0.6, 42, 1], [0.7, 34, 0], [0.82, 34, 0], [0.93, 30, -1], [1, 30, -1],
  ];
  const keyTimes = KEYS.map((k) => k[0]).join(";");
  const splines = KEYS.slice(1).map(() => "0.5 0 0.1 1").join(";");
  const anim = (attr, values) =>
    `<animate attributeName="${attr}" dur="${DUR}s" repeatCount="indefinite" calcMode="spline" keyTimes="${keyTimes}" keySplines="${splines}" values="${values.join(";")}"/>`;
  const move = (values) =>
    `<animateTransform attributeName="transform" type="translate" dur="${DUR}s" repeatCount="indefinite" calcMode="spline" keyTimes="${keyTimes}" keySplines="${splines}" values="${values.join(";")}"/>`;
  const acc = t.acc.header;
  const lit = (i) => KEYS.map((k) => (k[2] === i ? acc : t.edge));
  const drops = (z0, z1) => ex.map((q) => seg(P(q.u, q.v, z0), P(q.u, q.v, z1))).join("");
  const dot = (p, r, fill) => `<ellipse cx="${r1(p[0])}" cy="${r1(p[1])}" rx="${r1(r * C.S)}" ry="${r1(r * C.S * C.k)}" style="stroke:none;fill:${fill}"/>`;

  const plate = (p, i, zTop, extra = "") =>
    `<path d="${p.sil}" stroke="${t.edge}">${anim("stroke", lit(i))}</path><path class="nf lo" d="${p.crease}"/>${extra}`;

  const [za0, zu0] = zs(KEYS[0][1]);
  const dy = (z) => r1(-z * lift);

  // the database plate and its drums, which never move
  let db = plate(solid(P, front, pr, pi, 0, T), 0);
  for (const cx of DRUMS) {
    const cy = D - DR - 6;
    const ring = rrect(cx - DR, cy - DR, cx + DR, cy + DR, DR, 14);
    const inner = rrect(cx - DR + 1.2, cy - DR + 1.2, cx + DR - 1.2, cy + DR - 1.2, DR - 1.2, 14);
    const s = solid(P, front, ring, inner, T, T + DH);
    const band = run(ring, front);
    db += `<path class="edge" d="${s.sil}"/><path class="nf lo" d="${s.crease}"/>`;
    db += `<path class="nf lo" d="${open(ringAt(P, band, T + DH * 0.36)) + open(ringAt(P, band, T + DH * 0.68))}"/>`;
  }

  // the API plate, drawn at z 0 and lifted; its ports ride with it
  let ports = "";
  for (let r = 0; r < 2; r++) for (let k = 0; k < 6; k++) ports += dot(P(22 + k * 17.6, 30 + r * 36, T), 0.9, t.edge);
  const api = plate(solid(P, front, pr, pi, 0, T), 1) + ports;

  // the interface plate: a window on its lid, with a title bar, three lights, a sidebar and three panes
  const SIDE = rrect(6, 19, 36, D - 6, 3, 4);
  const PANES = [rrect(42, 19, W - 6, 52, 3, 4), rrect(42, 58, 84, D - 6, 3, 4), rrect(90, 58, W - 6, D - 6, 3, 4)];
  const firstLight = KEYS.map((k) => (k[2] < 0 ? acc : t.edge));
  const ui =
    plate(solid(P, front, pr, pi, 0, TU), 2) +
    `<path class="nf lo" d="${seg(P(4, 13, TU), P(W - 4, 13, TU))}"/>` +
    `<path class="nf lo" d="${poly(ringAt(P, SIDE, TU))}"/>` +
    `<path class="nf mid" d="${PANES.map((r) => poly(ringAt(P, r, TU))).join("")}"/>` +
    [0, 1, 2].map((k) => {
      const p = P(10 + k * 6, 6.5, TU);
      return k === 0
        ? `<ellipse cx="${r1(p[0])}" cy="${r1(p[1])}" rx="${r1(0.85 * C.S)}" ry="${r1(0.85 * C.S * C.k)}" style="stroke:none" fill="${acc}">${anim("fill", firstLight)}</ellipse>`
        : dot(p, 0.85, t.edge);
    }).join("");

  // Back to front: the database, the drops up to the API plate, the API plate, the drops up to the interface, the interface.
  const figure = `${db}
<path class="dash" d="${drops(T, za0)}">${anim("d", KEYS.map((k) => drops(T, zs(k[1])[0])))}</path>
<g transform="translate(0 ${dy(za0)})">${move(KEYS.map((k) => `0 ${dy(zs(k[1])[0])}`))}${api}</g>
<path class="dash" d="${drops(za0 + T, zu0)}">${anim("d", KEYS.map((k) => { const [za, zu] = zs(k[1]); return drops(za + T, zu); }))}</path>
<g transform="translate(0 ${dy(zu0)})">${move(KEYS.map((k) => `0 ${dy(zs(k[1])[1])}`))}${ui}</g>`;

  const words = (x, y) => `<g transform="translate(${x} ${y})">
  <text class="mono up" x="0" y="0" font-size="12" style="animation-delay:.1s">SDE II · NEEVCLOUD · BENGALURU</text>
  <text class="up" x="-2" y="50" font-size="46" font-weight="600" letter-spacing="-1" style="animation-delay:.2s">Manjunath R</text>
  <path class="rule fade" d="M0 72H${narrow ? W_NARROW - 48 : 300}" style="animation-delay:.5s"/>
  <path class="acc draw nf" pathLength="1" d="M0 72H64" style="stroke-width:2;animation-delay:.6s"/>
  <text class="up" x="0" y="102" font-size="18" style="animation-delay:.35s">Frontend and full-stack engineer.</text>
  <text class="up muted" x="0" y="128" font-size="16" style="animation-delay:.45s">I build fast, accessible web apps.</text>
</g>`;
  const title = "Manjunath R, frontend and full-stack engineer";
  // Narrow: the words, then the figure under them.
  if (narrow) {
    const body = `${words(24, 40)}
<g class="fade" style="animation-delay:.2s"><g transform="translate(${W_NARROW / 2 - 200 * 0.7} ${286 - 166 * 0.7}) scale(.7)">${figure}</g></g>`;
    return svg(W_NARROW, 390, title, t, "", body, acc);
  }
  const body = `
<g class="fade" style="animation-delay:.2s"><g transform="translate(468 -14) scale(.84)">${figure}</g></g>
${words(24, 78)}`;
  return svg(840, 250, title, t, "", body, acc);
}

// ── GitHub data ───────────────────────────────────────────────────────────────────

async function gql(query, variables = {}) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "profile-readme-build" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GitHub GraphQL failed: ${res.status} ${JSON.stringify(json.errors ?? json)}`);
  return json.data;
}

// Says which token is in use and how much it can see, so a token without private access shows up in the log.
async function describeToken() {
  const which = process.env.PROFILE_TOKEN ? "PROFILE_TOKEN" : "GITHUB_TOKEN";
  try {
    const { viewer } = await gql(`{viewer{login repositories(privacy:PRIVATE,ownerAffiliations:OWNER){totalCount}}}`);
    console.log(`Token: ${which}, acting as ${viewer.login}, sees ${viewer.repositories.totalCount} private repos.`);
  } catch {
    console.log(`Token: ${which}, which cannot read the viewer (a workflow token): public data only.`);
  }
  // REST supports fine-grained tokens fully, where GraphQL does not always.
  try {
    const repos = await rest("/user/repos?visibility=private&affiliation=owner&per_page=100");
    const prs = await rest(`/search/issues?q=${encodeURIComponent(`author:${LOGIN} type:pr`)}&per_page=1`);
    console.log(`REST: ${repos.length} private repos, ${prs.total_count} PRs by search.`);
  } catch (err) {
    console.log(`REST check failed: ${err.message}`);
  }
}

async function rest(path) {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: { Authorization: `Bearer ${TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "profile-readme-build" },
  });
  if (!res.ok) throw new Error(`${res.status} on ${path.split("?")[0]}`);
  return res.json();
}

async function load() {
  await describeToken();
  const { user } = await gql(
    `query($login:String!){user(login:$login){
      createdAt
      pullRequests{totalCount}
      contributionsCollection{contributionYears contributionCalendar{totalContributions weeks{contributionDays{date weekday contributionCount}}}}
      repositories(ownerAffiliations:OWNER,isFork:false,privacy:PUBLIC,first:100){totalCount nodes{stargazerCount languages(first:10,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}}}
    }}`,
    { login: LOGIN },
  );
  const cc = user.contributionsCollection;
  const years = cc.contributionYears;
  const perYear = await gql(
    `query($login:String!){user(login:$login){${years
      .map((y) => `y${y}:contributionsCollection(from:"${y}-01-01T00:00:00Z",to:"${y}-12-31T23:59:59Z"){contributionCalendar{totalContributions}}`)
      .join(" ")}}}`,
    { login: LOGIN },
  );
  const allTime = years.reduce((n, y) => n + perYear.user[`y${y}`].contributionCalendar.totalContributions, 0);

  const days = cc.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
  let longest = 0, streak = 0;
  for (const d of days) { streak = d.contributionCount ? streak + 1 : 0; longest = Math.max(longest, streak); }
  let current = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].contributionCount) current++;
    else if (i === days.length - 1) continue; // today may not have started
    else break;
  }

  const langs = new Map();
  for (const repo of user.repositories.nodes)
    for (const e of repo.languages.edges) {
      const l = langs.get(e.node.name) ?? { name: e.node.name, color: e.node.color ?? "#8b949e", size: 0 };
      l.size += e.size;
      langs.set(l.name, l);
    }

  return {
    since: new Date(user.createdAt).getUTCFullYear(),
    year: cc.contributionCalendar.totalContributions,
    allTime,
    prs: user.pullRequests.totalCount,
    stars: user.repositories.nodes.reduce((n, r) => n + r.stargazerCount, 0),
    repos: user.repositories.totalCount,
    longest,
    current,
    weeks: cc.contributionCalendar.weeks,
    langs: [...langs.values()].sort((a, b) => b.size - a.size),
  };
}

// ── Stats ─────────────────────────────────────────────────────────────────────────

function stats(t, d, built, narrow = false) {
  const items = [
    [fmt(d.year), "contributions · 1y"],
    [fmt(d.allTime), `since ${d.since}`],
    [fmt(d.prs), "pull requests"],
    [fmt(d.stars), "stars earned"],
    [fmt(d.repos), "public repos"],
  ];
  // Wide: one row of five. Narrow: two columns, three rows.
  const W = narrow ? W_NARROW : 840, perRow = narrow ? 2 : items.length, w = W / perRow, rowH = 84;
  const cells = items
    .map(([n, label], i) => {
      const col = i % perRow, row = Math.floor(i / perRow);
      const x = col * w + (col ? 22 : 0), y = row * rowH;
      return `<g class="up" style="animation-delay:${0.1 + i * 0.08}s">
  <path class="acc nf" d="M${x} ${52 + y}H${x + 16}" style="stroke-width:2"/>
  <text x="${x}" y="${92 + y}" font-size="32" font-weight="500" letter-spacing="-.5" style="font-variant-numeric:tabular-nums">${esc(n)}</text>
  <text class="mono" x="${x}" y="${118 + y}" font-size="11">${esc(label.toUpperCase())}</text>
</g>${col ? `<path class="rule" d="M${r1(col * w)} ${60 + y}V${124 + y}"/>` : ""}`;
    })
    .join("\n");
  const rows = Math.ceil(items.length / perRow);
  const body = `
<text class="mono" x="0" y="20" font-size="11">GITHUB</text>
<text class="mono" x="${W}" y="20" font-size="11" text-anchor="end">UPDATED ${esc(built.toUpperCase())}</text>
<path class="rule" d="M0 34H${W}"/>
${cells}`;
  return svg(W, 140 + (rows - 1) * rowH, `GitHub stats: ${items.map(([n, l]) => `${n} ${l}`).join(", ")}`, t, "", body, t.acc.stats);
}

// ── The contribution calendar, as a city of Hairline plates ───────────────────────

function city(t, d, narrow = false) {
  const CELL = 10, BOX = 7.4, MAXH = 46, acc = t.acc.city;
  const W = narrow ? W_NARROW : 840;
  const weeks = d.weeks;
  const cols = [];
  let max = 1, busiest = null;
  weeks.forEach((w, wi) =>
    w.contributionDays.forEach((day) => {
      cols.push({ wi, dow: day.weekday, n: day.contributionCount, date: day.date });
      if (day.contributionCount > max) max = day.contributionCount;
      if (!busiest || day.contributionCount > busiest.n) busiest = { n: day.contributionCount, date: day.date, wi, dow: day.weekday };
    }),
  );
  const height = (n) => (n ? 3 + MAXH * Math.sqrt(n / max) : 0.6);

  // A low azimuth lays the year out almost flat across a wide card, weeks running left to right.
  // A narrow card turns the year to run down the diagonal, so it can use height instead.
  const C = narrow ? Cam(38, 0.5, 1) : Cam(16, 0.5, 1);
  const L = weeks.length * CELL, Dd = 7 * CELL;
  // Fitted to the ground and the columns as they stand (plus room for the busiest day's label).
  const box = [[0, 0, 0], [L, 0, 0], [0, Dd, 0], [L, Dd, 0], [0, Dd + 14, 0],
    ...cols.map((k) => [k.wi * CELL, k.dow * CELL, height(k.n) + (k.n === max ? 18 : 0)])];
  const H = narrow ? 300 : 205;
  C.S = Math.min((W - 40) / bounds(C, box).w, H / bounds(C, box).h);
  // A narrow card is as tall as the city turns out, with room for the month labels below.
  const drawnH = bounds(C, box).h * C.S;
  fit(C, box, W / 2, narrow ? 56 + drawnH / 2 : 160);
  const cardH = narrow ? Math.round(56 + drawnH + 36) : 280;
  const P = proj(C), front = facing(C);
  const s = Math.sin(C.az), c = Math.cos(C.az);
  cols.sort((a, b) => (a.wi * s + a.dow * c) - (b.wi * s + b.dow * c));

  let moving = "", still = "";
  for (const col of cols) {
    const x0 = col.wi * CELL, y0 = col.dow * CELL;
    const [ring, inner] = rings(x0, y0, x0 + BOX, y0 + BOX, 1.2, 0.9);
    const flat = solid(P, front, ring, inner, 0, 0.6);
    if (!col.n) {
      const tile = `<path class="lo" d="${flat.sil}"/>`;
      moving += tile;
      still += tile;
      continue;
    }
    const tall = solid(P, front, ring, inner, 0, height(col.n));
    // Busier days lean further from the plain line colour into the accent.
    const hot = busiest && col.date === busiest.date;
    const stroke = `style="stroke:${hot ? acc : mix(t.edge, acc, 0.15 + 0.75 * Math.sqrt(col.n / max))}"`;
    const begin = r1(0.25 + col.wi * 0.03 + col.dow * 0.012);
    const grow = (from, to) =>
      `<animate attributeName="d" begin="${begin}s" dur="1s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="${EASE}" values="${from};${to}"/>`;
    moving += `<path ${stroke} d="${flat.sil}">${grow(flat.sil, tall.sil)}</path><path class="nf lo" d="${flat.crease}">${grow(flat.crease, tall.crease)}</path>`;
    still += `<path ${stroke} d="${tall.sil}"/><path class="nf lo" d="${tall.crease}"/>`;
  }

  // Months along the front edge, at the first week each one starts.
  // A narrow card has room for every other month.
  let months = "", seen = "", shown = 0;
  weeks.forEach((w, wi) => {
    const first = w.contributionDays[0].date.slice(0, 7);
    if (first === seen) return;
    const isNew = seen !== "";
    seen = first;
    if (!isNew || wi > weeks.length - 3) return;
    if (narrow && shown++ % 2) return;
    const p = P(wi * CELL, Dd + 6, 0);
    const m = new Date(first + "-01T00:00:00Z").toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
    months += `<text class="mono" x="${r1(p[0])}" y="${r1(p[1] + 12)}" font-size="${narrow ? 11 : 10}">${m.toUpperCase()}</text>`;
  });

  let mark = "";
  if (busiest && busiest.n) {
    const top = P(busiest.wi * CELL + BOX / 2, busiest.dow * CELL + BOX / 2, height(busiest.n));
    const end = [top[0], top[1] - 26];
    const delay = r1(0.25 + busiest.wi * 0.03 + 1.1);
    mark = `<g class="fade" style="animation-delay:${delay}s">
  <path class="dash" d="${seg([top[0], top[1] - 3], end)}"/>
  <ellipse class="accf" style="stroke:none" cx="${r1(top[0])}" cy="${r1(top[1])}" rx="2" ry="1"/>
  <text class="mono accf" x="${r1(end[0])}" y="${r1(end[1] - 6)}" font-size="${narrow ? 11 : 10}" text-anchor="${narrow ? "end" : "middle"}">${busiest.n} ON ${esc(day(busiest.date).toUpperCase())}</text>
</g>`;
  }

  const body = `
<text class="mono" x="0" y="20" font-size="11">${narrow ? "CONTRIBUTIONS" : "CONTRIBUTIONS · LAST 12 MONTHS"}</text>
<text class="mono" x="${W}" y="20" font-size="11" text-anchor="end">${fmt(d.year)} IN THE PAST YEAR</text>
<path class="rule" d="M0 34H${W}"/>
<g class="moving">${moving}</g>
<g class="still">${still}</g>
${months}
${mark}`;
  return svg(W, cardH, `${fmt(d.year)} contributions in the last year, drawn as an isometric city of columns, one per day`, t, "", body, acc);
}

// ── Languages ─────────────────────────────────────────────────────────────────────

function languages(t, d, narrow = false) {
  const W = narrow ? W_NARROW : 840;
  const total = d.langs.reduce((n, l) => n + l.size, 0) || 1;
  const top = d.langs.slice(0, 6);
  const rest = total - top.reduce((n, l) => n + l.size, 0);
  const list = rest > 0 ? [...top, { name: "Other", color: t.edge, size: rest }] : top;
  // The accent, fading toward the faint line colour language by language.
  const acc = t.acc.langs;
  const shade = (i) => (i === 0 ? acc : mix(mix(acc, t.edge, 0.55), t.lo, (i - 1) / Math.max(1, list.length - 1)));
  let x = 0;
  const bar = list
    .map((l, i) => {
      const w = (l.size / total) * W;
      const fill = shade(i);
      const part = `<rect x="${r1(x)}" y="56" width="${r1(Math.max(w - 2, 1))}" height="6" rx="1.5" fill="${fill}" class="grow" style="animation-delay:${0.15 + i * 0.1}s"/>`;
      x += w;
      return part;
    })
    .join("");
  // Wide: a fixed column per language, the name over its share, so no width has to be guessed.
  // Narrow: two columns of rows, each share set against the column's right edge.
  const step = W / list.length, colW = W / 2;
  const legend = list
    .map((l, i) => {
      const pct = ((l.size / total) * 100).toFixed(1) + "%";
      const delay = `style="animation-delay:${0.3 + i * 0.07}s"`;
      if (narrow) {
        const lx = (i % 2) * colW, ly = 96 + Math.floor(i / 2) * 28;
        return `<g class="up" ${delay}>
  <circle cx="${lx + 4}" cy="${ly - 5}" r="3.5" fill="${shade(i)}"/>
  <text x="${lx + 14}" y="${ly}" font-size="15">${esc(l.name)}</text>
  <text class="mono" x="${lx + colW - 24}" y="${ly}" font-size="12" text-anchor="end">${pct}</text>
</g>`;
      }
      const lx = r1(i * step);
      return `<g class="up" ${delay}>
  <circle cx="${lx + 4}" cy="91" r="3.5" fill="${shade(i)}"/>
  <text x="${lx + 14}" y="96" font-size="13">${esc(l.name)}</text>
  <text class="mono" x="${lx + 14}" y="114" font-size="11">${pct}</text>
</g>`;
    })
    .join("\n");
  const body = `
<text class="mono" x="0" y="20" font-size="11">${narrow ? "LANGUAGES" : "LANGUAGES · PUBLIC REPOSITORIES"}</text>
<text class="mono" x="${W}" y="20" font-size="11" text-anchor="end">BY SIZE OF CODE</text>
<path class="rule" d="M0 34H${W}"/>
${bar}
${legend}`;
  const css = `.grow{transform-box:fill-box;transform-origin:left;animation:grow 1.1s ${EASE_CSS} both}
@keyframes grow{from{transform:scaleX(0)}to{transform:none}}`;
  return svg(W, narrow ? 96 + Math.ceil(list.length / 2) * 28 - 6 : 124, `Languages: ${list.map((l) => `${l.name} ${((l.size / total) * 100).toFixed(1)}%`).join(", ")}`, t, css, body, acc);
}

// ── Words: what I bring, and where I brought it ───────────────────────────────────

// Breaks text into lines that fit a width, from an average glyph width for the system sans.
function wrap(text, width, size) {
  const max = Math.floor(width / (size * 0.5));
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && (line + " " + word).length > max) { lines.push(line); line = word; }
    else line = line ? line + " " + word : word;
  }
  if (line) lines.push(line);
  return lines;
}
const lines = (text, x, y, width, size, lead, cls = "") =>
  wrap(text, width, size)
    .map((l, i) => `<text class="${cls}" x="${x}" y="${y + i * lead}" font-size="${size}">${esc(l)}</text>`)
    .join("");

// Three small Hairline drawings, one per strength, each fitted into an 84 × 64 box.
function glyphs(t, acc) {
  const C = Cam(45, 0.5, 1.5);
  const one = (box, draw) => {
    fit(C, box, 42, 34);
    return draw(proj(C), facing(C));
  };
  const plate = (P, f, x0, y0, x1, y1, z0, z1, style = "") => {
    const [ring, inner] = rings(x0, y0, x1, y1, 4, 1.2);
    const s = solid(P, f, ring, inner, z0, z1);
    return `<path ${style} d="${s.sil}"/><path class="nf lo" d="${s.crease}"/>`;
  };
  const rise = (dz, delay) =>
    `<animateTransform attributeName="transform" type="translate" begin="${delay}s" dur="1.1s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="${EASE}" values="0 0;0 ${r1(-dz)}"/>`;

  // 01, from zero: a plate lifting off the dashed outline of where it started.
  const zero = one([[0, 0, 0], [30, 30, 0], [0, 0, 22], [30, 30, 22]], (P, f) => {
    const [ring] = rings(0, 0, 30, 30, 4, 1.2);
    const lift = 16 * C.S * Math.sqrt(1 - C.k * C.k);
    const ex = extremes(P, ring);
    const drops = ex.map((q) => seg(P(q.u, q.v, 0), P(q.u, q.v, 16))).join("");
    return `<path class="dash" d="${poly(ringAt(P, ring, 0))}"/>
<path class="dash fade" style="animation-delay:1.3s" d="${drops}"/>
<g>${rise(lift, 0.4)}${plate(P, f, 0, 0, 30, 30, 0, 4, `style="stroke:${acc}"`)}</g>`;
  });

  // 02, fast: three columns stepping down, the shortest lit.
  const fast = one([[0, 0, 0], [40, 12, 0], [0, 0, 30], [40, 12, 30]], (P, f) =>
    [[0, 30], [14, 15], [28, 5]].map(([x, h], i) => {
      const [ring, inner] = rings(x, 0, x + 10, 12, 2, 1);
      const flat = solid(P, f, ring, inner, 0, 0.6), tall = solid(P, f, ring, inner, 0, h);
      const grow = (a, b) =>
        `<animate attributeName="d" begin="${0.4 + i * 0.15}s" dur="1s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="${EASE}" values="${a};${b}"/>`;
      const stroke = i === 2 ? `style="stroke:${acc}"` : `class="edge"`;
      return `<path ${stroke} d="${flat.sil}">${grow(flat.sil, tall.sil)}</path><path class="nf lo" d="${flat.crease}">${grow(flat.crease, tall.crease)}</path>`;
    }).join(""),
  );

  // 03, teams: three plates side by side, the middle one raised and lit.
  const team = one([[0, 0, 0], [52, 16, 0], [0, 0, 14], [52, 16, 14]], (P, f) =>
    [0, 18, 36].map((x, i) => {
      const z = i === 1 ? 8 : 0;
      const lift = 8 * C.S * Math.sqrt(1 - C.k * C.k);
      const style = i === 1 ? `style="stroke:${acc}"` : `class="edge"`;
      return i === 1
        ? `<g>${rise(lift, 0.6)}${plate(P, f, x, 0, x + 16, 16, 0, 4, style)}</g>`
        : plate(P, f, x, 0, x + 16, 16, z, z + 4, style);
    }).join(""),
  );
  return [zero, fast, team];
}

const BRING = [
  ["Zero to production", "I take products from a blank page to production, then stay and own them. NeevCloud's billing platform started with no spec, and it's mine end to end."],
  ["Speed people feel", "Slow is a bug to me. Page load from 13.4s to 2.1s, a core query from 10.2s to 0.4s, Lighthouse up by a fifth."],
  ["Teams that ship faster", "I have led teams of 3 and 5, and I build what others reuse: a WCAG AA component library, and tooling adopted office-wide."],
];
const bringTitle = `What I bring: ${BRING.map(([a, b]) => `${a}. ${b}`).join(" ")}`;

// Narrow: the three stacked, each drawing beside its words.
function bringNarrow(t) {
  const acc = t.acc.bring, g = glyphs(t, acc), X = 84, TW = W_NARROW - X;
  let y = 52, out = "";
  BRING.forEach(([title, body], i) => {
    const n = wrap(body, TW, 15).length;
    out += `<g class="up" style="animation-delay:${0.1 + i * 0.12}s">
  <g transform="translate(0 ${y - 4}) scale(.82)">${g[i]}</g>
  <text class="mono accf" x="${X}" y="${y + 6}" font-size="11">0${i + 1}</text>
  <text x="${X}" y="${y + 30}" font-size="18" font-weight="600">${esc(title)}</text>
  ${lines(body, X, y + 55, TW, 15, 22, "muted")}
</g>`;
    y += Math.max(84, 55 + (n - 1) * 22 + 16) + 18;
    if (i < BRING.length - 1) out += `<path class="rule" d="M${X} ${y - 18}H${W_NARROW}"/>`;
  });
  const body = `
<text class="mono" x="0" y="20" font-size="11">WHAT I BRING</text>
<path class="rule" d="M0 34H${W_NARROW}"/>
${out}`;
  return svg(W_NARROW, y - 8, bringTitle, t, "", body, acc);
}

function bring(t, narrow = false) {
  if (narrow) return bringNarrow(t);
  const acc = t.acc.bring, items = BRING;
  const g = glyphs(t, acc), w = 280;
  const tallest = Math.max(...items.map(([, b]) => wrap(b, w - 34, 13.5).length));
  const h = 182 + (tallest - 1) * 20 + 18;
  const cols = items
    .map(([title, body], i) => {
      const x = i * w + (i ? 16 : 0);
      return `<g class="up" style="animation-delay:${0.1 + i * 0.12}s">
  <g transform="translate(${x - 6} 44)">${g[i]}</g>
  <text class="mono accf" x="${x}" y="134" font-size="11">0${i + 1}</text>
  <text x="${x}" y="158" font-size="17" font-weight="600">${esc(title)}</text>
  ${lines(body, x, 182, w - 34, 13.5, 20, "muted")}
</g>${i ? `<path class="rule" d="M${i * w} 120V${h - 6}"/>` : ""}`;
    })
    .join("\n");
  const body = `
<text class="mono" x="0" y="20" font-size="11">WHAT I BRING</text>
<path class="rule" d="M0 34H840"/>
${cols}`;
  return svg(840, h, bringTitle, t, "", body, acc);
}

const ROLES = [
  ["NOV 2025 – NOW", "NeevCloud", "SDE II · AI and GPU cloud", [
    "Built the company's billing and operations platform from scratch, and own it end to end: 15+ databases, 50+ tables, 118 REST endpoints, and the cross-team decisions that shape it.",
    "Set its bar: a CI gate of 2,240 tests with custom guards, one shared data grid for 54 tables, and security hardening. Co-lead of the Python SDK.",
  ]],
  ["FEB – NOV 2025", "Infosys BPM", "Systems Engineer, Frontend", [
    "Led a team of 3 on a drag-and-drop reconciliation workflow builder. My component library lifted team velocity 25%, and the Biome and Husky setup I brought in went office-wide.",
  ]],
  ["JUN – SEP 2024", "Webknot Technologies", "SDE Intern", [
    "Led a team of 5 rebuilding Printvenue's store from PHP to Next.js, owning cart, checkout, payments and SEO. Cart completion up 15%.",
  ]],
  ["FEB – APR 2024", "Starwatch Technologies", "Full Stack Intern", [
    "Live tracking for 150+ vehicles: moved filtering to a FastAPI backend and cut page load from 13.4s to 2.1s.",
  ]],
  ["2022 – 2025", "Freelance", "Full Stack, part-time", [
    "A live IoT dashboard for ~20 devices across 5+ ponds, and a weather app shipped to AWS EKS in about 80 hours.",
  ]],
];

// Wide: dates in their own column, then the spine, then the words.
// Narrow: the spine at the edge, and the date, company and role stacked over the words.
function work(t, narrow = false) {
  const acc = t.acc.work, roles = ROLES;
  const W = narrow ? W_NARROW : 840;
  const X = narrow ? 6 : 150, TX = X + (narrow ? 20 : 22), TEXT = W - TX;
  const size = narrow ? 15 : 13.5, lead = narrow ? 22 : 20;
  let y = 64, rows = "", dots = [];
  roles.forEach(([when, org, role, points], i) => {
    const delay = 0.15 + i * 0.12;
    const date = `<text class="mono${i === 0 ? " accf" : ""}" x="${narrow ? TX : 0}" y="${y}" font-size="11">${esc(when)}</text>`;
    let row, ly;
    if (narrow) {
      row = `${date}
  <text x="${TX}" y="${y + 26}" font-size="18" font-weight="600">${esc(org)}</text>
  <text class="muted" x="${TX}" y="${y + 48}" font-size="15">${esc(role)}</text>`;
      ly = y + 75;
    } else {
      row = `${date}
  <text x="${TX}" y="${y + 1}" font-size="16" font-weight="600">${esc(org)}<tspan class="muted" font-weight="400" dx="8">${esc(role)}</tspan></text>`;
      ly = y + 25;
    }
    for (const p of points) {
      row += lines(p, TX, ly, TEXT, size, lead, "muted");
      ly += wrap(p, TEXT, size).length * lead + 4;
    }
    dots.push([y - 4, i === 0, delay]);
    rows += `<g class="up" style="animation-delay:${delay}s">${row}</g>\n`;
    y = ly + (narrow ? 22 : 18);
  });
  const h = y - 10;
  const spine = `<path class="mid nf draw" pathLength="1" d="M${X} ${dots[0][0]}V${dots[dots.length - 1][0]}" style="animation-duration:1.4s;animation-delay:.1s"/>`;
  const marks = dots
    .map(([cy, now, delay]) =>
      now
        ? `<g class="fade" style="animation-delay:${delay}s"><circle cx="${X}" cy="${cy}" r="7" style="fill:none;stroke:${acc};stroke-opacity:.35"/><circle cx="${X}" cy="${cy}" r="3.5" style="stroke:none;fill:${acc}"/></g>`
        : `<circle class="fade" cx="${X}" cy="${cy}" r="3.5" style="fill:${t.plate};stroke:${t.edge};animation-delay:${delay}s"/>`,
    )
    .join("");
  const body = `
<text class="mono" x="0" y="20" font-size="11">EXPERIENCE</text>
<text class="mono" x="${W}" y="20" font-size="11" text-anchor="end">${narrow ? "FULL RESUME ON MY SITE" : "FULL RESUME ON MANJUNATH18.VERCEL.APP"}</text>
<path class="rule" d="M0 34H${W}"/>
${spine}
${rows}${marks}`;
  return svg(W, h, `Experience: ${roles.map(([w, o, r, p]) => `${o}, ${r}, ${w}. ${p.join(" ")}`).join(" ")}`, t, "", body, acc);
}

// ── Write ─────────────────────────────────────────────────────────────────────────

mkdirSync(OUT, { recursive: true });
const write = (name, text) => writeFileSync(new URL(name, OUT), text);
// Every card in four files: light and dark, each wide and narrow (-m, for phones).
const SIZES = [["", false], ["-m", true]];
for (const [mode, t] of Object.entries(THEMES))
  for (const [suffix, narrow] of SIZES) {
    write(`header-${mode}${suffix}.svg`, header(t, narrow));
    write(`bring-${mode}${suffix}.svg`, bring(t, narrow));
    write(`work-${mode}${suffix}.svg`, work(t, narrow));
  }

if (!TOKEN) {
  console.log("No token: wrote the header and the word cards only. Set GITHUB_TOKEN to draw the stats.");
} else {
  const data = await load();
  const built = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  for (const [mode, t] of Object.entries(THEMES))
    for (const [suffix, narrow] of SIZES) {
      write(`stats-${mode}${suffix}.svg`, stats(t, data, built, narrow));
      write(`activity-${mode}${suffix}.svg`, city(t, data, narrow));
      write(`languages-${mode}${suffix}.svg`, languages(t, data, narrow));
    }
  console.log(`Drew ${data.year} contributions, ${data.langs.length} languages, ${data.prs} PRs.`);
}
