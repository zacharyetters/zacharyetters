// Fetches the profile content the website publishes at /profile.json and
// saves it to content/site.json, which scripts/generate.mjs builds from.
//
//   npm run sync                          # the live site
//   npm run sync -- https://example.com   # another deployment
//   npm run sync -- ./profile.json        # a local file, e.g. from a site build
//
// The data is checked before anything is written, so a broken or changed
// endpoint fails here instead of producing an empty profile.

import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "content/site.json");
const source = process.argv[2] || "https://www.zacharyetters.com";

// The real file is about 3 KB. Anything far larger is not the profile, so
// stop reading instead of holding it all in memory.
const MAX_BYTES = 256 * 1024;
const tooLarge = (what) => new Error(`${what} is larger than ${MAX_BYTES / 1024} KB, so it is not a profile.json`);

async function load(from) {
	if (!/^https?:\/\//.test(from)) {
		if (statSync(from).size > MAX_BYTES) throw tooLarge(from);
		return JSON.parse(readFileSync(from, "utf8"));
	}
	const url = new URL(from.endsWith(".json") ? from : `${from.replace(/\/$/, "")}/profile.json`);
	// Plain HTTP is only allowed for a local development server.
	const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (url.protocol !== "https:" && !local) throw new Error(`${url} must use https://`);

	console.log(`Fetching ${url}`);
	// The timeout covers reading the body as well as connecting.
	const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
	if (!res.ok) throw new Error(`${url} returned ${res.status} ${res.statusText}`);
	if (new URL(res.url).protocol !== url.protocol) throw new Error(`${url} redirected to ${res.url}`);
	const type = res.headers.get("content-type") ?? "";
	if (!type.includes("json")) throw new Error(`${url} returned ${type || "no content type"}, not JSON`);
	if (Number(res.headers.get("content-length")) > MAX_BYTES) throw tooLarge(url);

	// Content-Length can be missing or wrong, so count the bytes as they arrive.
	const chunks = [];
	let received = 0;
	for await (const chunk of res.body) {
		received += chunk.byteLength;
		if (received > MAX_BYTES) {
			await res.body.cancel().catch(() => {});
			throw tooLarge(url);
		}
		chunks.push(chunk);
	}
	return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const problems = [];
const isText = (v) => typeof v === "string" && v.trim() !== "";
// Links end up in the README, so only accept https:// URLs.
const isHttps = (v) => isText(v) && URL.canParse(v) && new URL(v).protocol === "https:";
const isIcon = (v) => v && ["lucide", "simple-icons"].includes(v.type) && isText(v.name);

function list(data, key, fields) {
	const value = data[key];
	if (!Array.isArray(value) || value.length === 0) {
		problems.push(`"${key}" should be a non-empty list`);
		return [];
	}
	return value.map((item, n) => {
		const kept = {};
		for (const [field, check] of Object.entries(fields)) {
			if (!check(item?.[field])) problems.push(`${key}[${n}].${field} is missing or invalid`);
			kept[field] = item?.[field];
		}
		return kept;
	});
}

async function main() {
	const data = await load(source);
	if (data.version !== 1) {
		throw new Error(`Expected profile.json version 1, got ${data.version}. Update scripts/sync.mjs and generate.mjs for the new format.`);
	}
	if (!isText(data.name)) problems.push('"name" is missing');
	if (!isHttps(data.url)) problems.push('"url" should be an https:// URL');
	if (!Array.isArray(data.about) || data.about.length === 0 || !data.about.every(isText)) {
		problems.push('"about" should be a non-empty list of paragraphs');
	}

	// Keep only the fields the generator uses, so unrelated additions to the
	// endpoint do not show up as changes here.
	const site = {
		version: 1,
		name: data.name,
		url: data.url,
		overview: list(data, "overview", { icon: isIcon, text: isText }),
		socials: list(data, "socials", { icon: isIcon, text: isText, link: isHttps }),
		about: data.about,
		work: list(data, "work", { title: isText, company: isText, duration: isText, description: isText }),
		education: list(data, "education", {
			degreeType: isText,
			degree: isText,
			school: isText,
			gpa: isText,
			graduation: isText,
		}),
	};

	if (problems.length > 0) {
		throw new Error(`profile.json failed validation:\n  - ${problems.join("\n  - ")}`);
	}

	// Report which sections changed, for the workflow's pull request.
	const previous = existsSync(target) ? JSON.parse(readFileSync(target, "utf8")) : {};
	const changed = Object.keys(site).filter((key) => JSON.stringify(site[key]) !== JSON.stringify(previous[key]));
	writeFileSync(target, `${JSON.stringify(site, null, "\t")}\n`);
	console.log(changed.length ? `Updated content/site.json: ${changed.join(", ")}` : "content/site.json is already up to date.");
	if (process.env.GITHUB_OUTPUT) {
		appendFileSync(process.env.GITHUB_OUTPUT, `sections=${changed.join(", ") || "none"}\n`);
	}
}

try {
	await main();
} catch (err) {
	console.error(err.message);
	process.exitCode = 1;
}
