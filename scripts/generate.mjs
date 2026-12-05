// Builds README.md and the SVG cards in assets/ that make up the profile.
// They copy the look of https://www.zacharyetters.com: #121212 cards with a
// #353535 border on a #0b0b0b page, the #8552f4 accent, Geist Mono headings,
// Geist body text and the glowing "zachary's_portfolio_" letter background.
// Fonts are subset to the characters each card uses and embedded, so the
// cards render the same everywhere GitHub shows them.
//
// The content comes from content/site.json, which `npm run sync` fetches from
// https://www.zacharyetters.com/profile.json. Text that only the profile uses
// (the tagline, focus areas and site links) is set below.
// Run `npm run build` after either changes.

import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { icons as lucide } from "@iconify-json/lucide";
import { icons as simpleIcons } from "@iconify-json/simple-icons";
import { getIconData } from "@iconify/utils";
import * as fontkit from "fontkit";
import subsetFont from "subset-font";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "assets");

// ---------------------------------------------------------------- content

const site = JSON.parse(readFileSync(join(root, "content/site.json"), "utf8"));
const siteUrl = site.url.replace(/\/$/, "");

// Profile-only text that the website does not publish.
const tagline = ["Cybersecurity and artificial intelligence,", "with a focus on governance, risk & compliance (GRC)."];
const focus = ["Cybersecurity", "Governance, Risk & Compliance (GRC)", "Artificial Intelligence"];

// Cards to show in README.md. Every card is still built into assets/ on each
// sync, so setting one back to true and running `npm run build` shows it.
const show = { work: false, education: false };

// Buttons: the site's own sections, then its socials. GitHub links are left
// out because the profile is already on GitHub.
const buttons = [
	{ icon: { type: "lucide", name: "globe" }, text: new URL(siteUrl).hostname.replace(/^www\./, ""), link: siteUrl },
	{ icon: { type: "lucide", name: "notebook-pen" }, text: "Blog", link: `${siteUrl}/blog` },
	{ icon: { type: "lucide", name: "folder-git-2" }, text: "Projects", link: `${siteUrl}/projects` },
	...site.socials.filter((s) => new URL(s.link).hostname !== "github.com"),
];

// ---------------------------------------------------------------- theme

const color = {
	page: "#0b0b0b",
	card: "#121212",
	border: "#353535",
	primary: "#8552f4",
	primaryLight: "#a277ff",
	text: "#ffffff",
	body: "#e6e6e6",
	muted: "#c7c7c7",
	faint: "#8f8f8f",
	pattern: "#181818",
};

const W = 900; // every card shares one width, so they scale together
const PAD = 32;

// ---------------------------------------------------------------- fonts

const fontFiles = {
	sans: join(root, "scripts/fonts/Geist.woff2"),
	mono: join(root, "scripts/fonts/GeistMono.woff2"),
};
const fontBuffers = Object.fromEntries(
	Object.entries(fontFiles).map(([k, f]) => [k, readFileSync(f)]),
);
const fontObjects = Object.fromEntries(
	Object.entries(fontFiles).map(([k, f]) => [k, fontkit.openSync(f)]),
);
const instances = new Map();
function instance(family, weight) {
	const key = `${family}${weight}`;
	if (!instances.has(key)) {
		instances.set(key, fontObjects[family].getVariation({ wght: weight }));
	}
	return instances.get(key);
}

function measure(str, family, weight, size) {
	const font = instance(family, weight);
	return (font.layout(str).advanceWidth / font.unitsPerEm) * size;
}

function wrap(str, family, weight, size, width) {
	const lines = [];
	let line = "";
	for (const word of str.split(" ")) {
		const next = line ? `${line} ${word}` : word;
		if (line && measure(next, family, weight, size) > width) {
			lines.push(line);
			line = word;
		} else {
			line = next;
		}
	}
	if (line) lines.push(line);
	return lines;
}

// ---------------------------------------------------------------- svg helpers

const esc = (s) =>
	s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");

/** Returns the inner SVG of a lucide or Simple Icons icon, as the site's Icon.astro does. */
function iconBody({ type, name }) {
	const set = type === "simple-icons" ? simpleIcons : lucide;
	const data = getIconData(set, name);
	if (!data) throw new Error(`Unknown ${type} icon: ${name}`);
	return data.body;
}

/** Collects the text drawn in one SVG so its fonts can be subset to it. */
class Canvas {
	constructor() {
		this.parts = [];
		this.used = new Map(); // "mono700" -> Set of characters
	}
	add(markup) {
		this.parts.push(markup);
	}
	text(str, x, y, { family = "sans", weight = 400, size = 18, fill = color.body, cls = "", extra = "" } = {}) {
		const key = `${family}${weight}`;
		if (!this.used.has(key)) this.used.set(key, new Set());
		for (const ch of str) this.used.get(key).add(ch);
		this.add(
			`<text x="${x}" y="${y}" class="${key}${cls ? ` ${cls}` : ""}" font-size="${size}" fill="${fill}"${extra}>${esc(str)}</text>`,
		);
	}
	icon(icon, x, y, size, fill = color.primary) {
		this.add(
			`<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" color="${fill}">${iconBody(icon)}</svg>`,
		);
	}
	async fontCss() {
		const rules = [];
		for (const [key, chars] of this.used) {
			const family = key.startsWith("mono") ? "mono" : "sans";
			const weight = Number(key.replace(/\D/g, ""));
			const subset = await subsetFont(fontBuffers[family], [...chars].join(""), {
				targetFormat: "woff2",
				variationAxes: { wght: weight },
			});
			const fallback = family === "mono" ? "ui-monospace, monospace" : "system-ui, sans-serif";
			rules.push(
				`@font-face{font-family:"${key}";src:url(data:font/woff2;base64,${subset.toString("base64")}) format("woff2")}`,
				`.${key}{font-family:"${key}",${fallback}}`,
			);
		}
		return rules.join("");
	}
	async render(width, height, title, extraCss = "", defs = "") {
		const css = (await this.fontCss()) + extraCss;
		return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<style>${css}</style>${defs}
${this.parts.join("\n")}
</svg>
`;
	}
}

// Each file name carries a hash of its contents, like the website's Open Graph
// images. GitHub serves README images with a 5-minute cache, so a changed card
// gets a new URL and shows up at once instead of after the cache expires.
const files = new Map(); // "about" -> "about-3f9a1c2b.svg"

async function save(name, svg) {
	const hash = createHash("sha256").update(svg).digest("hex").slice(0, 8);
	const file = `${name}-${hash}.svg`;
	files.set(name, file);
	writeFileSync(join(out, file), svg);
	console.log(`assets/${file}  ${(svg.length / 1024).toFixed(1)} KB`);
}

const lucideIcon = (name) => ({ type: "lucide", name });

/** Draws a site-style section heading; returns the y below it. */
function cardHeading(c, icon, title) {
	c.icon(lucideIcon(icon), PAD, PAD + 1, 28);
	c.text(title, PAD + 42, PAD + 24, { family: "mono", weight: 700, size: 28, fill: color.text });
	return PAD + 24 + 22;
}

function frame(height) {
	return `<rect x="0.5" y="0.5" width="${W - 1}" height="${height - 1}" fill="${color.card}" stroke="${color.border}"/>`;
}

// ---------------------------------------------------------------- header

function mulberry32(seed) {
	return () => {
		seed |= 0;
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function headerTitle() {
	return `${site.name}: ${tagline.join(" ")} ${site.overview.map((o) => o.text).join(", ")}.`;
}

async function header() {
	const H = 300;
	const c = new Canvas();
	c.add(`<rect width="${W}" height="${H}" fill="${color.page}"/>`);

	// Background: rows of the site's repeating phrase, with a few glowing letters.
	const phrase = "zachary's_portfolio_";
	const size = 22;
	const advance = measure("a", "mono", 400, size);
	const cols = Math.ceil(W / advance) + 1;
	const rowHeight = 30;
	const rows = Math.ceil(H / rowHeight) + 1;
	const grid = [];
	for (let r = 0; r < rows; r++) {
		const offset = (r * 7) % phrase.length;
		let line = "";
		for (let i = 0; i < cols; i++) line += phrase[(i + offset) % phrase.length];
		grid.push(line);
		c.text(line, 0, 20 + r * rowHeight, { family: "mono", weight: 400, size, fill: color.pattern });
	}

	// Glowing letters sit outside the card so the content stays clean.
	const card = { x: 24, y: 24, w: W - 48, h: H - 48 };
	const rand = mulberry32(8552);
	let placed = 0;
	while (placed < 16) {
		const r = Math.floor(rand() * rows);
		const i = Math.floor(rand() * cols);
		const x = i * advance;
		const y = 20 + r * rowHeight;
		const insideCard =
			x > card.x - advance && x < card.x + card.w && y > card.y && y < card.y + card.h + size;
		const offCanvas = x + advance > W || y > H;
		if (insideCard || offCanvas || grid[r][i] === "_" || grid[r][i] === "'") continue;
		const delay = (rand() * 8).toFixed(2);
		c.text(grid[r][i], x.toFixed(1), y, {
			family: "mono",
			weight: 700,
			size,
			fill: color.primary,
			cls: "glyph",
			extra: ` filter="url(#glow)" style="animation-delay:-${delay}s"`,
		});
		placed++;
	}
	// A soft accent wash in the corner, like the site's background light.
	c.add(`<rect width="${W}" height="${H}" fill="url(#wash)"/>`);
	c.add(
		`<rect x="${card.x + 0.5}" y="${card.y + 0.5}" width="${card.w}" height="${card.h}" fill="${color.card}" stroke="${color.border}"/>`,
	);

	// Left: eyebrow, name, tagline, accent bar.
	const left = card.x + 40;
	c.add(`<rect x="${left}" y="70" width="11" height="11" fill="${color.primary}"/>`);
	c.text(new URL(siteUrl).hostname.replace(/^www\./, "").toUpperCase(), left + 22, 81, {
		family: "mono",
		weight: 500,
		size: 15,
		fill: color.primaryLight,
		extra: ' letter-spacing="3"',
	});
	c.text(site.name, left - 3, 146, { family: "mono", weight: 700, size: 52, fill: color.text });
	tagline.forEach((line, n) => {
		c.text(line, left, 188 + n * 28, { size: 19, fill: color.muted });
	});
	c.add(`<rect x="${left}" y="236" width="150" height="4" fill="url(#bar)"/>`);

	// Right: the sidebar overview list from the homepage.
	const divider = 560;
	c.add(`<line x1="${divider}" y1="64" x2="${divider}" y2="236" stroke="${color.border}"/>`);
	const right = divider + 40;
	c.text("OVERVIEW", right, 92, {
		family: "mono",
		weight: 500,
		size: 13,
		fill: color.faint,
		extra: ' letter-spacing="3"',
	});
	const step = site.overview.length > 3 ? 32 : 42;
	site.overview.slice(0, 4).forEach((item, n) => {
		const y = 136 + n * step;
		c.icon(item.icon, right, y - 18, 24);
		c.text(item.text, right + 36, y, { size: 18, fill: color.text });
	});

	const defs = `
<defs>
<filter id="glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<radialGradient id="wash" cx="1" cy="0" r="0.6"><stop offset="0" stop-color="${color.primary}" stop-opacity="0.22"/><stop offset="1" stop-color="${color.primary}" stop-opacity="0"/></radialGradient>
<linearGradient id="bar"><stop offset="0" stop-color="${color.primary}"/><stop offset="0.6" stop-color="${color.primary}" stop-opacity="0.6"/><stop offset="1" stop-color="${color.primary}" stop-opacity="0"/></linearGradient>
</defs>`;
	const css =
		".glyph{opacity:.25;animation:pulse 8s ease-in-out infinite}" +
		"@keyframes pulse{0%,100%{opacity:.18}45%,55%{opacity:1}}" +
		"@media (prefers-reduced-motion:reduce){.glyph{animation:none;opacity:.8}}";
	await save("header", await c.render(W, H, headerTitle(), css, defs));
}

// ---------------------------------------------------------------- about

function aboutTitle() {
	return `About me. ${site.about.join(" ")} Focus areas: ${focus.join("; ")}.`;
}

async function aboutCard() {
	const c = new Canvas();
	let y = cardHeading(c, "user", "About me");
	const width = W - PAD * 2;
	for (const p of site.about) {
		y += 14;
		for (const line of wrap(p, "sans", 400, 18, width)) {
			y += 29;
			c.text(line, PAD, y, { size: 18, fill: color.body });
		}
	}

	// Focus areas as tag chips, like the tags on the blog.
	y += 44;
	c.text("FOCUS AREAS", PAD, y + 4, {
		family: "mono",
		weight: 500,
		size: 13,
		fill: color.faint,
		extra: ' letter-spacing="3"',
	});
	y += 22;
	let x = PAD;
	const chipH = 32;
	for (const tag of focus) {
		const w = measure(tag, "mono", 500, 14) + 24;
		if (x + w > W - PAD) {
			x = PAD;
			y += chipH + 10;
		}
		c.add(
			`<rect x="${x + 0.5}" y="${y + 0.5}" width="${w.toFixed(1)}" height="${chipH}" fill="${color.primary}" fill-opacity="0.12" stroke="${color.primary}"/>`,
		);
		c.text(tag, (x + 12).toFixed(1), y + 21, { family: "mono", weight: 500, size: 14, fill: "#d9c8ff" });
		x += w + 10;
	}
	y += chipH + PAD;

	c.parts.unshift(frame(y));
	await save("about", await c.render(W, y, aboutTitle()));
}

// ---------------------------------------------------------------- timeline cards

const describeWork = (j) => `${j.title}, ${j.company}, ${j.duration}. ${j.description}`;
const describeEducation = (s) => `${s.degreeType} in ${s.degree}, ${s.school}, ${s.graduation}, ${s.gpa}.`;

async function listCard(name, icon, heading, entries, draw, describe) {
	const c = new Canvas();
	let y = cardHeading(c, icon, heading);
	entries.forEach((entry, n) => {
		if (n > 0) {
			y += 22;
			c.add(`<line x1="${PAD}" y1="${y}" x2="${W - PAD}" y2="${y}" stroke="${color.border}"/>`);
		}
		y = draw(c, entry, y);
	});
	y += PAD;
	c.parts.unshift(frame(y));
	await save(name, await c.render(W, y, `${heading}. ${entries.map(describe).join(" ")}`));
}

function drawWork(c, job, y) {
	y += 34;
	c.text(job.duration, PAD, y, { size: 16, fill: color.muted });
	y += 32;
	c.text(job.title, PAD, y, { family: "mono", weight: 700, size: 21, fill: color.text });
	y += 30;
	c.text(job.company, PAD, y, { size: 18, fill: color.body });
	y += 8;
	for (const line of wrap(job.description, "sans", 400, 17, W - PAD * 2)) {
		y += 27;
		c.text(line, PAD, y, { size: 17, fill: color.muted });
	}
	return y;
}

function drawEducation(c, school, y) {
	y += 34;
	c.text(school.graduation, PAD, y, { size: 16, fill: color.muted });
	y += 32;
	c.text(school.degreeType, PAD, y, { family: "mono", weight: 700, size: 21, fill: color.text });
	y += 30;
	c.text(school.degree, PAD, y, { size: 18, fill: color.body });
	y += 28;
	c.text(`${school.school}  ·  ${school.gpa}`, PAD, y, { size: 16, fill: color.muted });
	return y;
}

// ---------------------------------------------------------------- buttons

const buttonFile = (text) => `button-${text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;

async function button({ icon, text }) {
	const c = new Canvas();
	const size = 15;
	const iconSize = 18;
	const h = 40;
	const w = Math.ceil(16 + iconSize + 10 + measure(text, "mono", 500, size) + 18);
	c.add(
		`<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" fill="${color.card}" stroke="${color.primary}"/>`,
	);
	c.icon(icon, 16, (h - iconSize) / 2, iconSize, color.primaryLight);
	c.text(text, 16 + iconSize + 10, 25, { family: "mono", weight: 500, size, fill: color.text });
	await save(buttonFile(text), await c.render(w, h, text));
}

// ---------------------------------------------------------------- readme

// Links open in a new tab so the profile stays open behind them.
const newTab = 'target="_blank" rel="noopener noreferrer"';

/** Alt text for an attribute: plain ASCII quotes, HTML-escaped. */
const alt = (s) => esc(s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"'));

function readme() {
	const links = buttons
		.map((b) => `  <a href="${esc(b.link)}" ${newTab}><img src="assets/${files.get(buttonFile(b.text))}" height="40" alt="${alt(b.text)}"></a>`)
		.join("\n");
	const card = (file, title) => `<img src="assets/${files.get(file)}" width="100%" alt="${alt(title)}">`;
	const text = `<!-- Built by scripts/generate.mjs from content/site.json. Run \`npm run sync\` and \`npm run build\` instead of editing this file. -->

<a href="${esc(siteUrl)}" ${newTab}><img src="assets/${files.get("header")}" width="100%" alt="${alt(headerTitle())}"></a>

<p>
${links}
</p>

${[
		card("about", aboutTitle()),
		show.work && card("experience", `Work Experience. ${site.work.map(describeWork).join(" ")}`),
		show.education && card("education", `Education. ${site.education.map(describeEducation).join(" ")}`),
	]
		.filter(Boolean)
		.join("\n\n")}
`;
	writeFileSync(join(root, "README.md"), text);
	console.log("README.md");
}

// ---------------------------------------------------------------- build

// Start clean so a removed social link does not leave its button behind.
mkdirSync(out, { recursive: true });
for (const file of readdirSync(out)) {
	if (file.endsWith(".svg")) rmSync(join(out, file));
}

await header();
await aboutCard();
await listCard("experience", "briefcase-business", "Work Experience", site.work, drawWork, describeWork);
await listCard("education", "graduation-cap", "Education", site.education, drawEducation, describeEducation);
for (const b of buttons) await button(b);
readme();
