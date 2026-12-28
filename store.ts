import {
	arr,
	bool,
	eq,
	type FacetHost,
	int,
	invalid,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	BotProfileId,
	MAX_BOT_MEMORY_NOTES,
	MAX_PERSON_MEMORY_NOTES,
	type MemoryNote,
	type PersonNote,
} from "./contract.ts";
import { botsPlugin } from "./plugin.ts";

export const StoredBotProfile = obj({
	thing: BotProfileId,
	shape: str(),
	color: str(),
	expression: str(),
	role: str(),
	pinned: bool(),
});

export type StoredBotProfile = Static<typeof StoredBotProfile>;

export const StoredBotMeta = obj({
	session: SessionId,
	profileThing: str(),
	voiceId: str(),
	creatorPerson: str(),
	usePersonalProfile: bool(),
});

export type StoredBotMeta = Static<typeof StoredBotMeta>;

export const StoredBotMemory = obj({
	id: str(),
	session: SessionId,
	text: str(),
	createdAt: int(),
	byPerson: str(),
	byName: str(),
	until: str(),
});

export type StoredBotMemory = Static<typeof StoredBotMemory>;

export const StoredPersonMemory = obj({
	id: str(),
	person: PersonId,
	text: str(),
	createdAt: int(),
});

export type StoredPersonMemory = Static<typeof StoredPersonMemory>;

/** Existing v1 table kept untouched for zero-migration upgrade safety. */
const Profiles = botsPlugin.table("profiles", {
	version: 1,
	columns: {
		thing: BotProfileId,
		shape: str(),
		color: str(),
		expression: str(),
		role: str(),
		pinned: bool(),
	},
	key: ["thing"],
});

/** Additive v1 table for per-bot voice sync, creator attribution, profile mapping, and personal profile opt-in. */
const BotMeta = botsPlugin.table("bot-meta", {
	version: 1,
	columns: {
		session: SessionId,
		profileThing: str(),
		voiceId: str(),
		creatorPerson: str(),
		usePersonalProfile: bool(),
	},
	key: ["session"],
	indexes: {
		by_profile: ["profileThing", "session"],
	},
});

/** Additive v1 table for structured 1-line bot memory notes. */
const BotMemories = botsPlugin.table("bot-memories", {
	version: 1,
	columns: {
		id: str(),
		session: SessionId,
		text: str(),
		createdAt: int(),
		byPerson: str(),
		byName: str(),
		until: str(),
	},
	key: ["id"],
	indexes: {
		by_session: ["session", "createdAt", "id"],
	},
});

/** Additive v1 table for per-person personal profile notes ("What bots know about me"). */
const PersonMemories = botsPlugin.table("person-memories", {
	version: 1,
	columns: {
		id: str(),
		person: PersonId,
		text: str(),
		createdAt: int(),
	},
	key: ["id"],
	indexes: {
		by_person: ["person", "createdAt", "id"],
	},
});

export const BotProfileStore = botsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		profiles: queries(StoredBotProfile, { one: obj({ thing: BotProfileId }) }),
		put: method(StoredBotProfile, nul()),
		patch: method(
			obj({
				thing: BotProfileId,
				shape: opt(str()),
				color: opt(str()),
				expression: opt(str()),
				role: opt(str()),
				pinned: opt(bool()),
			}),
			StoredBotProfile,
		),
		clear: method(obj({ thing: BotProfileId }), nul()),

		meta: queries(StoredBotMeta, { one: obj({ session: SessionId }) }),
		patchMeta: method(
			obj({
				session: SessionId,
				profileThing: opt(str()),
				voiceId: opt(str()),
				creatorPerson: opt(str()),
				usePersonalProfile: opt(bool()),
			}),
			StoredBotMeta,
		),

		botMemories: queries(StoredBotMemory, { bySession: obj({ session: SessionId }) }),
		addBotMemory: method(
			obj({
				session: SessionId,
				text: str(),
				byPerson: str(),
				byName: str(),
				until: str(),
			}),
			StoredBotMemory,
		),
		updateBotMemory: method(
			obj({
				session: SessionId,
				id: str(),
				text: str(),
				until: opt(str()),
				byName: opt(str()),
			}),
			StoredBotMemory,
		),
		forgetBotMemory: method(
			obj({
				session: SessionId,
				id: opt(str()),
				match: opt(str()),
			}),
			obj({
				removed: int(),
				ambiguous: opt(arr(obj({ id: str(), text: str() }))),
			}),
		),

		personMemories: queries(StoredPersonMemory, { byPerson: obj({ person: PersonId }) }),
		addPersonMemory: method(obj({ person: PersonId, text: str() }), StoredPersonMemory),
		removePersonMemory: method(obj({ person: PersonId, id: str() }), obj({ removed: int() })),
	},
});

export function toPublicMemoryNote(row: StoredBotMemory): MemoryNote {
	return {
		id: row.id,
		text: row.text,
		createdAt: row.createdAt,
		byName: row.byName,
		...(row.until.length > 0 ? { until: row.until } : {}),
	};
}

export function toPublicPersonNote(row: StoredPersonMemory): PersonNote {
	return {
		id: row.id,
		text: row.text,
		createdAt: row.createdAt,
	};
}

export function isMemoryExpired(until: string | undefined, nowMs = Date.now()): boolean {
	if (until === undefined || until === "") return false;
	if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return false;
	const today = new Date(nowMs).toISOString().slice(0, 10);
	return until < today;
}

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(BotProfileStore, (_params, self) => {
		const profiles = self.table(Profiles);
		const metaTable = self.table(BotMeta);
		const botMemoriesTable = self.table(BotMemories);
		const personMemoriesTable = self.table(PersonMemories);

		return {
			profiles: self.queries(
				profiles,
				{
					map: ({ thing, shape, color, expression, role, pinned }) => ({
						thing,
						shape,
						color,
						expression,
						role,
						pinned,
					}),
					reads: ["thing", "shape", "color", "expression", "role", "pinned"],
				},
				{
					one: ({ thing }: { thing: BotProfileId }) => query(Profiles).where((row) => eq(row.thing, thing)),
				},
			),
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(profiles, row);
					return null;
				}, ctx),
			patch: ({ thing, shape, color, expression, role, pinned }, ctx) =>
				self.tx(async (tx) => {
					const existing = await tx.get(profiles, { thing });
					if (existing === undefined) throw invalid("args", `work.bots: profile ${thing} not found`);
					const next: StoredBotProfile = {
						thing,
						shape: shape ?? existing.shape,
						color: color ?? existing.color,
						expression: expression ?? existing.expression,
						role: role ?? existing.role,
						pinned: pinned ?? existing.pinned,
					};
					tx.put(profiles, next);
					return next;
				}, ctx),
			clear: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(profiles, { thing });
					// Also purge BotMeta & BotMemories belonging to the deleted bot profile so no orphaned rows accumulate.
					const metas: StoredBotMeta[] = [];
					for await (const row of tx.rows(
						metaTable,
						query(BotMeta).where((row) => eq(row.profileThing, thing)),
					)) {
						metas.push(row);
					}
					for (const meta of metas) {
						tx.delete(metaTable, { session: meta.session });
						for await (const mem of tx.rows(
							botMemoriesTable,
							query(BotMemories).where((row) => eq(row.session, meta.session)),
						)) {
							tx.delete(botMemoriesTable, { id: mem.id });
						}
					}
					return null;
				}, ctx),

			meta: self.queries(
				metaTable,
				{
					map: ({ session, profileThing, voiceId, creatorPerson, usePersonalProfile }) => ({
						session,
						profileThing,
						voiceId,
						creatorPerson,
						usePersonalProfile,
					}),
					reads: ["session", "profileThing", "voiceId", "creatorPerson", "usePersonalProfile"],
				},
				{
					one: ({ session }: { session: SessionId }) => query(BotMeta).where((row) => eq(row.session, session)),
				},
			),
			patchMeta: ({ session, profileThing, voiceId, creatorPerson, usePersonalProfile }, ctx) =>
				self.tx(async (tx) => {
					const existing = await tx.get(metaTable, { session });
					const next: StoredBotMeta = {
						session,
						profileThing: profileThing ?? existing?.profileThing ?? "",
						voiceId: voiceId ?? existing?.voiceId ?? "",
						creatorPerson: creatorPerson ?? existing?.creatorPerson ?? "",
						usePersonalProfile: usePersonalProfile ?? existing?.usePersonalProfile ?? true,
					};
					tx.put(metaTable, next);
					return next;
				}, ctx),

			botMemories: self.queries(
				botMemoriesTable,
				{
					map: ({ id, session, text, createdAt, byPerson, byName, until }) => ({
						id,
						session,
						text,
						createdAt,
						byPerson,
						byName,
						until,
					}),
					reads: ["id", "session", "text", "createdAt", "byPerson", "byName", "until"],
				},
				{
					bySession: ({ session }: { session: SessionId }) =>
						query(BotMemories)
							.where((row) => eq(row.session, session))
							.orderBy((row) => row.createdAt),
				},
			),
			addBotMemory: ({ session, text, byPerson, byName, until }, ctx) =>
				self.tx(async (tx) => {
					const existing: StoredBotMemory[] = [];
					for await (const row of tx.rows(
						botMemoriesTable,
						query(BotMemories)
							.where((row) => eq(row.session, session))
							.orderBy((row) => row.createdAt),
					)) {
						existing.push(row);
					}
					const norm = text.trim().toLowerCase();
					const duplicate = existing.find((row) => row.text.trim().toLowerCase() === norm);
					if (duplicate !== undefined) {
						const updated: StoredBotMemory = {
							...duplicate,
							text: text.trim(),
							byName: byName || duplicate.byName,
							until,
							createdAt: Date.now(),
						};
						tx.put(botMemoriesTable, updated);
						return updated;
					}
					const active = existing.filter((row) => !isMemoryExpired(row.until));
					for (const row of existing) {
						if (isMemoryExpired(row.until)) tx.delete(botMemoriesTable, { id: row.id });
					}
					if (active.length >= MAX_BOT_MEMORY_NOTES) {
						throw invalid(
							"args",
							`work.bots: memory limit reached (${MAX_BOT_MEMORY_NOTES} notes). Forget an older note first.`,
						);
					}
					const row: StoredBotMemory = {
						id: uuidv7(),
						session,
						text: text.trim(),
						createdAt: Date.now(),
						byPerson,
						byName,
						until,
					};
					tx.put(botMemoriesTable, row);
					return row;
				}, ctx),
			updateBotMemory: ({ session, id, text, until, byName }, ctx) =>
				self.tx(async (tx) => {
					const cleanId = id.trim();
					const existing = await tx.get(botMemoriesTable, { id: cleanId });
					if (existing === undefined || existing.session !== session) {
						throw invalid("args", `work.bots: memory note "${cleanId}" not found`);
					}
					const next: StoredBotMemory = {
						...existing,
						text: text.trim(),
						until: until === undefined ? existing.until : until,
						byName: byName === undefined ? existing.byName : byName,
					};
					tx.put(botMemoriesTable, next);
					return next;
				}, ctx),
			forgetBotMemory: ({ session, id, match }, ctx) =>
				self.tx(async (tx) => {
					const existing: StoredBotMemory[] = [];
					for await (const row of tx.rows(
						botMemoriesTable,
						query(BotMemories).where((row) => eq(row.session, session)),
					)) {
						existing.push(row);
					}
					if (id !== undefined && id.trim().length > 0) {
						const target = existing.find((row) => row.id === id.trim());
						if (target !== undefined) {
							tx.delete(botMemoriesTable, { id: target.id });
							return { removed: 1 };
						}
						return { removed: 0 };
					}
					const needle = match?.trim().toLowerCase() ?? "";
					if (needle.length < 3) {
						throw invalid(
							"args",
							"work.bots: forget match must be at least 3 characters (or specify an exact note id)",
						);
					}
					const active: StoredBotMemory[] = [];
					for (const row of existing) {
						if (isMemoryExpired(row.until)) {
							tx.delete(botMemoriesTable, { id: row.id });
						} else {
							active.push(row);
						}
					}
					const matched = active.filter((row) => row.text.toLowerCase().includes(needle));
					if (matched.length === 0) return { removed: 0 };
					// Bounded deletion: never mass-wipe multiple notes from a broad substring match.
					if (matched.length > 1) {
						return {
							removed: 0,
							ambiguous: matched.map((row) => ({ id: row.id, text: row.text })),
						};
					}
					tx.delete(botMemoriesTable, { id: matched[0]!.id });
					return { removed: 1 };
				}, ctx),

			personMemories: self.queries(
				personMemoriesTable,
				{
					map: ({ id, person, text, createdAt }) => ({ id, person, text, createdAt }),
					reads: ["id", "person", "text", "createdAt"],
				},
				{
					byPerson: ({ person }: { person: PersonId }) =>
						query(PersonMemories)
							.where((row) => eq(row.person, person))
							.orderBy((row) => row.createdAt),
				},
			),
			addPersonMemory: ({ person, text }, ctx) =>
				self.tx(async (tx) => {
					const existing: StoredPersonMemory[] = [];
					for await (const row of tx.rows(
						personMemoriesTable,
						query(PersonMemories)
							.where((row) => eq(row.person, person))
							.orderBy((row) => row.createdAt),
					)) {
						existing.push(row);
					}
					const norm = text.trim().toLowerCase();
					const duplicate = existing.find((row) => row.text.trim().toLowerCase() === norm);
					if (duplicate !== undefined) {
						const updated: StoredPersonMemory = { ...duplicate, text: text.trim(), createdAt: Date.now() };
						tx.put(personMemoriesTable, updated);
						return updated;
					}
					if (existing.length >= MAX_PERSON_MEMORY_NOTES) {
						throw invalid(
							"args",
							`work.bots: personal profile limit reached (${MAX_PERSON_MEMORY_NOTES} notes). Remove an older note first.`,
						);
					}
					const row: StoredPersonMemory = {
						id: uuidv7(),
						person,
						text: text.trim(),
						createdAt: Date.now(),
					};
					tx.put(personMemoriesTable, row);
					return row;
				}, ctx),
			removePersonMemory: ({ person, id }, ctx) =>
				self.tx(async (tx) => {
					const existing = await tx.get(personMemoriesTable, { id });
					if (existing === undefined || existing.person !== person) return { removed: 0 };
					tx.delete(personMemoriesTable, { id });
					return { removed: 1 };
				}, ctx),
		};
	});
}
