/**
 * Herramientas de intervals.icu (fase 2).
 *
 * API: https://intervals.icu/api/v1/docs
 * Autenticación: Basic con usuario "API_KEY" y la key como contraseña.
 * La key vive como secreto en Cloudflare (INTERVALS_API_KEY), nunca en el código.
 * El athlete ID "0" significa "el dueño de la API key".
 */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const BASE = "https://intervals.icu/api/v1";
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato AAAA-MM-DD");

type Bindings = Env & { INTERVALS_API_KEY?: string; INTERVALS_ATHLETE_ID?: string };

class IntervalsError extends Error {}

async function api(env: Bindings, path: string, init?: RequestInit): Promise<unknown> {
	if (!env.INTERVALS_API_KEY) {
		throw new IntervalsError("Falta el secreto INTERVALS_API_KEY en Cloudflare.");
	}
	const res = await fetch(`${BASE}${path}`, {
		...init,
		headers: {
			Authorization: `Basic ${btoa(`API_KEY:${env.INTERVALS_API_KEY}`)}`,
			Accept: "application/json",
			...(init?.body ? { "Content-Type": "application/json" } : {}),
		},
	});
	if (!res.ok) {
		const body = (await res.text()).slice(0, 300);
		throw new IntervalsError(`intervals.icu respondió ${res.status}: ${body}`);
	}
	const text = await res.text();
	return text ? JSON.parse(text) : null;
}

function athlete(env: Bindings): string {
	return encodeURIComponent(env.INTERVALS_ATHLETE_ID || "0");
}

function ok(data: unknown) {
	return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}

function fail(err: unknown) {
	const msg = err instanceof IntervalsError ? err.message : `Error inesperado: ${String(err)}`;
	return { content: [{ type: "text" as const, text: msg }], isError: true };
}

// Campos útiles de una actividad; la respuesta completa es enorme.
const CAMPOS_ACTIVIDAD = [
	"id", "start_date_local", "type", "name", "description", "distance", "moving_time",
	"elapsed_time", "total_elevation_gain", "average_speed", "average_heartrate",
	"max_heartrate", "average_cadence", "icu_average_watts", "icu_weighted_avg_watts",
	"icu_training_load", "icu_intensity", "icu_ftp", "icu_ctl", "icu_atl", "calories",
	"perceived_exertion", "feel", "source", "_note",
] as const;

function resumir(a: Record<string, unknown>) {
	const out: Record<string, unknown> = {};
	for (const k of CAMPOS_ACTIVIDAD) if (a[k] !== undefined && a[k] !== null) out[k] = a[k];
	return out;
}

export function registerIntervalsTools(server: McpServer, env: Bindings) {
	const soloLectura = { readOnlyHint: true, openWorldHint: true };

	server.registerTool(
		"intervals_actividades",
		{
			title: "Actividades de intervals.icu",
			description:
				"Lista las actividades (entrenos realizados) entre dos fechas, con distancia, tiempo, pulso, potencia y carga. Fechas en AAAA-MM-DD.",
			inputSchema: z.object({
				desde: fecha.describe("Fecha inicial, AAAA-MM-DD"),
				hasta: fecha.describe("Fecha final, AAAA-MM-DD"),
			}),
			annotations: soloLectura,
		},
		async ({ desde, hasta }) => {
			try {
				const data = (await api(
					env,
					`/athlete/${athlete(env)}/activities?oldest=${desde}&newest=${hasta}`,
				)) as Record<string, unknown>[];
				return ok(data.map(resumir));
			} catch (e) {
				return fail(e);
			}
		},
	);

	server.registerTool(
		"intervals_actividad",
		{
			title: "Detalle de una actividad",
			description:
				"Detalle completo de una actividad de intervals.icu, incluidos los intervalos/vueltas. Usa el id que devuelve intervals_actividades (ej. i12345678).",
			inputSchema: z.object({ id: z.string().min(1).describe("ID de la actividad") }),
			annotations: soloLectura,
		},
		async ({ id }) => {
			try {
				return ok(await api(env, `/activity/${encodeURIComponent(id)}?intervals=true`));
			} catch (e) {
				return fail(e);
			}
		},
	);

	server.registerTool(
		"intervals_bienestar",
		{
			title: "Bienestar y forma",
			description:
				"Datos diarios de bienestar y forma entre dos fechas: fitness (ctl), fatiga (atl), forma, HRV, pulso en reposo, sueño, peso, etc.",
			inputSchema: z.object({
				desde: fecha.describe("Fecha inicial, AAAA-MM-DD"),
				hasta: fecha.describe("Fecha final, AAAA-MM-DD"),
			}),
			annotations: soloLectura,
		},
		async ({ desde, hasta }) => {
			try {
				return ok(await api(env, `/athlete/${athlete(env)}/wellness?oldest=${desde}&newest=${hasta}`));
			} catch (e) {
				return fail(e);
			}
		},
	);

	server.registerTool(
		"intervals_calendario",
		{
			title: "Calendario de entrenos",
			description:
				"Eventos del calendario entre dos fechas: entrenos planificados, notas, carreras. Devuelve el id de cada evento.",
			inputSchema: z.object({
				desde: fecha.describe("Fecha inicial, AAAA-MM-DD"),
				hasta: fecha.describe("Fecha final, AAAA-MM-DD"),
			}),
			annotations: soloLectura,
		},
		async ({ desde, hasta }) => {
			try {
				return ok(await api(env, `/athlete/${athlete(env)}/events?oldest=${desde}&newest=${hasta}`));
			} catch (e) {
				return fail(e);
			}
		},
	);

	server.registerTool(
		"intervals_crear_entreno",
		{
			title: "Crear entreno planificado",
			description:
				"Agrega un entreno planificado al calendario de intervals.icu (y de ahí se sincroniza a Garmin si está activado). " +
				"La descripción puede usar la sintaxis de entrenos de intervals, por ejemplo:\n" +
				"- 10m Z1\n- 4x\n- 5m Z4\n- 3m Z2\n- 10m Z1",
			inputSchema: z.object({
				fecha: fecha.describe("Día del entreno, AAAA-MM-DD"),
				nombre: z.string().min(1).max(200),
				deporte: z
					.enum(["Ride", "Run", "Swim", "WeightTraining", "Walk", "VirtualRide", "Other"])
					.describe("Tipo de deporte"),
				descripcion: z.string().max(5000).optional().describe("Pasos del entreno o notas"),
			}),
			annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
		},
		async ({ fecha: dia, nombre, deporte, descripcion }) => {
			try {
				const evento = await api(env, `/athlete/${athlete(env)}/events`, {
					method: "POST",
					body: JSON.stringify({
						category: "WORKOUT",
						start_date_local: `${dia}T00:00:00`,
						name: nombre,
						type: deporte,
						description: descripcion ?? "",
					}),
				});
				return ok(evento);
			} catch (e) {
				return fail(e);
			}
		},
	);

	server.registerTool(
		"intervals_borrar_evento",
		{
			title: "Borrar evento del calendario",
			description:
				"Borra un evento (entreno planificado, nota) del calendario de intervals.icu por su id. No borra actividades realizadas.",
			inputSchema: z.object({ id: z.number().int().positive().describe("ID del evento") }),
			annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
		},
		async ({ id }) => {
			try {
				await api(env, `/athlete/${athlete(env)}/events/${id}`, { method: "DELETE" });
				return ok({ borrado: id });
			} catch (e) {
				return fail(e);
			}
		},
	);
}
