/**
 * Reglas de acceso de entreno-mcp.
 *
 * - Autorización: solo entran los IDs numéricos de GitHub de ALLOWED_GITHUB_IDS.
 *   Se usa el ID y no el nombre de usuario porque el nombre se puede cambiar
 *   y otra persona podría registrar el nombre viejo.
 * - Redirecciones: un cliente solo se puede registrar si sus redirect_uris van
 *   a un host de ALLOWED_REDIRECT_HOSTS (Claude), así nadie registra un cliente
 *   falso que se lleve el código de autorización.
 */

// Lo que viaja cifrado dentro del token que recibe Claude. Solo lo mínimo:
// no se guarda el token de GitHub porque el MCP no lo necesita.
export type Props = {
	githubId: number;
	login: string;
};

function parseList(raw: string | undefined): string[] {
	return (raw ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
}

export function allowedGithubIds(env: Env): Set<number> {
	return new Set(
		parseList(env.ALLOWED_GITHUB_IDS)
			.map(Number)
			.filter((n) => Number.isSafeInteger(n) && n > 0),
	);
}

export function isAllowedUser(env: Env, githubId: unknown): boolean {
	return typeof githubId === "number" && allowedGithubIds(env).has(githubId);
}

export function isAllowedRedirect(env: Env, uri: unknown): boolean {
	if (typeof uri !== "string") return false;
	let url: URL;
	try {
		url = new URL(uri);
	} catch {
		return false;
	}
	if (url.protocol !== "https:" || url.username || url.password) return false;
	return parseList(env.ALLOWED_REDIRECT_HOSTS).includes(url.hostname);
}

export function deniedPage(): Response {
	const html = `<!doctype html><html lang="es"><meta charset="utf-8">
<title>Acceso denegado</title>
<body style="font-family:system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5">
<h1>No eres digno de esta información</h1>
<p>Pertenece a un dios celta del siglo III antes de Claude. Este servidor es privado y tu cuenta no está autorizada.</p>
</body></html>`;
	return new Response(html, {
		status: 403,
		headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
	});
}
