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

// The Hairline palette, with the plate set to GitHub's own background so plates hide what is behind them.
// Each card takes one accent, as each figure does on the portfolio, from the portfolio's own palette.
const THEMES = {
  light: {
    plate: "#ffffff", hi: "#1f2328", edge: "#a4a4ac", mid: "#c3c3c9", lo: "#e0e0e4", text: "#1f2328", muted: "#656d76",
    acc: { header: "#3d63dd", stats: "#0e7f86", city: "#1d8656", langs: "#c9561c" },
  },
  dark: {
    plate: "#0d1117", hi: "#d0d6e0", edge: "#5b5d64", mid: "#3e3e44", lo: "#29292d", text: "#e6edf3", muted: "#9198a1",
    acc: { header: "#93a9ff", stats: "#5fd0d6", city: "#62d6a2", langs: "#ffa06b" },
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

function header(t) {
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

  const body = `
<g class="fade" style="animation-delay:.2s"><g transform="translate(468 -14) scale(.84)">${figure}</g></g>
<g transform="translate(24 0)">
  <text class="mono up" x="0" y="78" font-size="12" style="animation-delay:.1s">SDE II · NEEVCLOUD · BENGALURU</text>
  <text class="up" x="-2" y="128" font-size="46" font-weight="600" letter-spacing="-1" style="animation-delay:.2s">Manjunath R</text>
  <path class="rule fade" d="M0 150H300" style="animation-delay:.5s"/>
  <path class="acc draw nf" pathLength="1" d="M0 150H64" style="stroke-width:2;animation-delay:.6s"/>
  <text class="up" x="0" y="180" font-size="18" style="animation-delay:.35s">Frontend and full-stack engineer.</text>
  <text class="up muted" x="0" y="206" font-size="16" style="animation-delay:.45s">I build fast, accessible web apps.</text>
</g>`;
  return svg(840, 250, "Manjunath R, frontend and full-stack engineer", t, "", body, acc);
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

function stats(t, d, built) {
  const items = [
    [fmt(d.year), "contributions · 1y"],
    [fmt(d.allTime), `since ${d.since}`],
    [fmt(d.prs), "pull requests"],
    [fmt(d.stars), "stars earned"],
    [fmt(d.repos), "public repos"],
  ];
  const w = 840 / items.length;
  const cells = items
    .map(([n, label], i) => {
      const x = i * w + (i ? 22 : 0);
      return `<g class="up" style="animation-delay:${0.1 + i * 0.08}s">
  <path class="acc nf" d="M${x} 52H${x + 16}" style="stroke-width:2"/>
  <text x="${x}" y="92" font-size="32" font-weight="500" letter-spacing="-.5" style="font-variant-numeric:tabular-nums">${esc(n)}</text>
  <text class="mono" x="${x}" y="118" font-size="11">${esc(label.toUpperCase())}</text>
</g>${i ? `<path class="rule" d="M${r1(i * w)} 60V124"/>` : ""}`;
    })
    .join("\n");
  const body = `
<text class="mono" x="0" y="20" font-size="11">GITHUB</text>
<text class="mono" x="840" y="20" font-size="11" text-anchor="end">UPDATED ${esc(built.toUpperCase())}</text>
<path class="rule" d="M0 34H840"/>
${cells}`;
  return svg(840, 140, `GitHub stats: ${items.map(([n, l]) => `${n} ${l}`).join(", ")}`, t, "", body, t.acc.stats);
}

// ── The contribution calendar, as a city of Hairline plates ───────────────────────

function city(t, d) {
  const CELL = 10, BOX = 7.4, MAXH = 46, acc = t.acc.city;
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

  // A low azimuth lays the year out almost flat across the card, weeks running left to right.
  const C = Cam(16, 0.5, 1);
  const L = weeks.length * CELL, Dd = 7 * CELL;
  // Fitted to the ground and the columns as they stand (plus room for the busiest day's label).
  const box = [[0, 0, 0], [L, 0, 0], [0, Dd, 0], [L, Dd, 0], [0, Dd + 14, 0],
    ...cols.map((k) => [k.wi * CELL, k.dow * CELL, height(k.n) + (k.n === max ? 18 : 0)])];
  C.S = Math.min(800 / bounds(C, box).w, 205 / bounds(C, box).h);
  fit(C, box, 420, 160);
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
  let months = "", seen = "";
  weeks.forEach((w, wi) => {
    const first = w.contributionDays[0].date.slice(0, 7);
    if (first === seen) return;
    const isNew = seen !== "";
    seen = first;
    if (!isNew || wi > weeks.length - 3) return;
    const p = P(wi * CELL, Dd + 6, 0);
    const m = new Date(first + "-01T00:00:00Z").toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
    months += `<text class="mono" x="${r1(p[0])}" y="${r1(p[1] + 12)}" font-size="10">${m.toUpperCase()}</text>`;
  });

  let mark = "";
  if (busiest && busiest.n) {
    const top = P(busiest.wi * CELL + BOX / 2, busiest.dow * CELL + BOX / 2, height(busiest.n));
    const end = [top[0], top[1] - 26];
    const delay = r1(0.25 + busiest.wi * 0.03 + 1.1);
    mark = `<g class="fade" style="animation-delay:${delay}s">
  <path class="dash" d="${seg([top[0], top[1] - 3], end)}"/>
  <ellipse class="accf" style="stroke:none" cx="${r1(top[0])}" cy="${r1(top[1])}" rx="2" ry="1"/>
  <text class="mono accf" x="${r1(end[0])}" y="${r1(end[1] - 6)}" font-size="10" text-anchor="middle">${busiest.n} ON ${esc(day(busiest.date).toUpperCase())}</text>
</g>`;
  }

  const body = `
<text class="mono" x="0" y="20" font-size="11">CONTRIBUTIONS · LAST 12 MONTHS</text>
<text class="mono" x="840" y="20" font-size="11" text-anchor="end">${fmt(d.year)} IN THE PAST YEAR</text>
<path class="rule" d="M0 34H840"/>
<g class="moving">${moving}</g>
<g class="still">${still}</g>
${months}
${mark}`;
  return svg(840, 280, `${fmt(d.year)} contributions in the last year, drawn as an isometric city of columns, one per day`, t, "", body, acc);
}

// ── Languages ─────────────────────────────────────────────────────────────────────

function languages(t, d) {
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
      const w = (l.size / total) * 840;
      const fill = shade(i);
      const part = `<rect x="${r1(x)}" y="56" width="${r1(Math.max(w - 2, 1))}" height="6" rx="1.5" fill="${fill}" class="grow" style="animation-delay:${0.15 + i * 0.1}s"/>`;
      x += w;
      return part;
    })
    .join("");
  // A fixed column per language, the name over its share, so no width has to be guessed.
  const step = 840 / list.length;
  const legend = list
    .map((l, i) => {
      const lx = r1(i * step), pct = ((l.size / total) * 100).toFixed(1) + "%";
      return `<g class="up" style="animation-delay:${0.3 + i * 0.07}s">
  <circle cx="${lx + 4}" cy="91" r="3.5" fill="${shade(i)}"/>
  <text x="${lx + 14}" y="96" font-size="13">${esc(l.name)}</text>
  <text class="mono" x="${lx + 14}" y="114" font-size="11">${pct}</text>
</g>`;
    })
    .join("\n");
  const body = `
<text class="mono" x="0" y="20" font-size="11">LANGUAGES · PUBLIC REPOSITORIES</text>
<text class="mono" x="840" y="20" font-size="11" text-anchor="end">BY SIZE OF CODE</text>
<path class="rule" d="M0 34H840"/>
${bar}
${legend}`;
  const css = `.grow{transform-box:fill-box;transform-origin:left;animation:grow 1.1s ${EASE_CSS} both}
@keyframes grow{from{transform:scaleX(0)}to{transform:none}}`;
  return svg(840, 124, `Languages: ${list.map((l) => `${l.name} ${((l.size / total) * 100).toFixed(1)}%`).join(", ")}`, t, css, body, acc);
}

// ── Write ─────────────────────────────────────────────────────────────────────────

mkdirSync(OUT, { recursive: true });
const write = (name, text) => writeFileSync(new URL(name, OUT), text);
for (const [mode, t] of Object.entries(THEMES)) write(`header-${mode}.svg`, header(t));

if (!TOKEN) {
  console.log("No token: wrote the header only. Set GITHUB_TOKEN to draw the stats.");
} else {
  const data = await load();
  const built = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  for (const [mode, t] of Object.entries(THEMES)) {
    write(`stats-${mode}.svg`, stats(t, data, built));
    write(`activity-${mode}.svg`, city(t, data));
    write(`languages-${mode}.svg`, languages(t, data));
  }
  console.log(`Drew ${data.year} contributions, ${data.langs.length} languages, ${data.prs} PRs.`);
}
