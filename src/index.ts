import { env } from "cloudflare:workers";
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler, getMcpAuthContext } from "agents/mcp/server";
import { isAllowedRedirect, isAllowedUser, type Props } from "./auth";
import { GitHubHandler } from "./github-handler";
import { registerIntervalsTools } from "./intervals";
import { registerGarminTools } from "./garmin";

// Módulos: cada uno se activa solo si su key está guardada como secreto.
// Así cada quien conecta solo intervals.icu, solo Garmin o los dos.
type Modulos = Env & { INTERVALS_API_KEY?: string; GARMIN_PERSONAL_API_KEY?: string };

function modulosActivos(e: Modulos): string[] {
	const activos: string[] = [];
	if (e.INTERVALS_API_KEY) activos.push("intervals.icu");
	if (e.GARMIN_PERSONAL_API_KEY) activos.push("Garmin");
	return activos;
}

function createServer() {
	const server = new McpServer({
		name: "entreno-mcp",
		version: "0.2.0",
	});
	const props = getMcpAuthContext()?.props as Props | undefined;
	const e = env as Modulos;
	const activos = modulosActivos(e);

	server.registerTool(
		"ping",
		{
			description:
				"Prueba de conexión de entreno-mcp. Dice con qué cuenta está conectado y qué módulos (intervals.icu, Garmin) están activos.",
			annotations: { readOnlyHint: true },
		},
		async () => ({
			content: [
				{
					type: "text",
					text:
						`entreno-mcp conectado como ${props?.login ?? "desconocido"}. ` +
						(activos.length
							? `Módulos activos: ${activos.join(" y ")}.`
							: "Ningún módulo activo: guarda INTERVALS_API_KEY y/o GARMIN_PERSONAL_API_KEY con `wrangler secret put`."),
				},
			],
		}),
	);

	if (e.INTERVALS_API_KEY) registerIntervalsTools(server, e);
	if (e.GARMIN_PERSONAL_API_KEY) registerGarminTools(server, e);

	return server;
}

const mcpHandler = createMcpHandler(createServer);

// Solo llega aquí una petición con un token válido, emitido para este servidor
// (la librería revisa firma, vencimiento y audiencia antes).
const apiHandler = {
	async fetch(request: Request, bindings: Env, ctx: ExecutionContext) {
		const props = (ctx as ExecutionContext & { props?: Props }).props;

		// Segunda revisión de la lista: si se saca a alguien de ALLOWED_GITHUB_IDS,
		// sus tokens dejan de servir de inmediato, sin esperar a que venzan.
		if (!isAllowedUser(bindings, props?.githubId)) {
			return new Response("Forbidden", { status: 403 });
		}

		// Límite de peticiones por usuario (ver wrangler.jsonc).
		const { success } = await bindings.RATE_LIMITER.limit({ key: String(props!.githubId) });
		if (!success) {
			return new Response("Demasiadas peticiones, espera un minuto.", {
				status: 429,
				headers: { "Retry-After": "60" },
			});
		}

		return mcpHandler(request, bindings, ctx);
	},
} satisfies ExportedHandler<Env>;

export default new OAuthProvider<Env>({
	apiHandler,
	apiRoute: "/mcp",
	authorizeEndpoint: "/authorize",
	clientRegistrationEndpoint: "/register",
	defaultHandler: GitHubHandler as any,
	tokenEndpoint: "/token",
	// El token de acceso vence en 1 hora; la sesión se renueva sola hasta 14 días.
	accessTokenTTL: 60 * 60,
	refreshTokenTTL: 14 * 24 * 60 * 60,
	// Solo se registran clientes que devuelven el código a Claude.
	clientRegistrationCallback: ({ clientMetadata }) => {
		const uris = clientMetadata.redirect_uris;
		if (!Array.isArray(uris) || uris.length === 0 || !uris.every((u) => isAllowedRedirect(env, u))) {
			return {
				code: "invalid_redirect_uri",
				description: "Este servidor solo acepta clientes de Claude.",
				status: 403,
			};
		}
	},
	// La URL a la que se conectan los clientes. Cada token queda atado a ella (audiencia).
	resourceMetadata: { resource: env.MCP_RESOURCE },
});
