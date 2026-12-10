import { afterEach, expect, test } from "bun:test";
import * as os from "node:os";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { insertTranscript, setTranscriptReadyHook, type EditorSinkHost } from "../extensions/voice/editor-sink";
import voiceExtension from "../extensions/voice";

/**
 * The extension republishes every finished dictation on Pi's inter-extension event bus so other
 * extensions (desktop notification, history, metrics) can react to it. These tests pin the two
 * halves of that contract: the payload, and the fact that a dictation which never reached an editor
 * is never announced.
 */

interface Emitted {
	name: string;
	data: { text: string; written: number; mode: string; at: number };
}

function loadExtension(): { emitted: Emitted[] } {
	const home = mkdtempSync(join(os.tmpdir(), "voice-transcript-event-"));
	const previousAgent = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = join(home, "agent");
	mkdirSync(join(home, "agent"));
	writeFileSync(
		join(home, "agent", "settings.json"),
		JSON.stringify({
			voice: {
				enabled: true,
				localModel: "whisper-small",
				language: "fa",
				previewEnabled: false,
				punctuationEnabled: false,
				punctuationNoticeShown: true,
				audioFeedback: false,
				onboarding: { completed: true },
			},
		})
	);
	const emitted: Emitted[] = [];
	voiceExtension({
		on: () => {},
		registerCommand: () => {},
		registerShortcut: () => {},
		registerTool: () => {},
		sendUserMessage: () => {},
		exec: async () => ({ stdout: "", stderr: "", code: 0 }),
		events: {
			on: () => {},
			emit: (name: string, data: Emitted["data"]) => emitted.push({ name, data }),
		},
	} as unknown as ExtensionAPI);
	// The extension owns the temp agent directory for the rest of the process; the tests that follow
	// only need the hook, so the environment is restored immediately.
	if (previousAgent === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previousAgent;
	rmSync(home, { recursive: true, force: true });
	return { emitted };
}

function fakeHost(buffer = ""): { host: EditorSinkHost; text: () => string } {
	let value = buffer;
	return {
		host: {
			hasUI: true,
			getEditorText: () => value,
			pasteToEditor: (text) => {
				value += text;
			},
			setEditorText: (text) => {
				value = text;
			},
		},
		text: () => value,
	};
}

afterEach(() => setTranscriptReadyHook(null));

test("a finished dictation is published as voicekit:transcript with the text and the write", () => {
	const { emitted } = loadExtension();
	const editor = fakeHost();

	const result = insertTranscript(editor.host, "سلام، این یک آزمایش تبدیل گفتار به متن فارسی است.");

	expect(emitted.length).toBe(1);
	expect(emitted[0]?.name).toBe("voicekit:transcript");
	expect(emitted[0]?.data.text).toBe("سلام، این یک آزمایش تبدیل گفتار به متن فارسی است.");
	expect(emitted[0]?.data.mode).toBe("paste");
	expect(emitted[0]?.data.written).toBe(result.written);
	expect(typeof emitted[0]?.data.at).toBe("number");
});

test("a dictation without an editor is not announced", () => {
	const { emitted } = loadExtension();

	insertTranscript({ ...fakeHost().host, hasUI: false }, "nowhere to put this");

	expect(emitted).toEqual([]);
});

test("an empty transcript is not announced", () => {
	const { emitted } = loadExtension();

	insertTranscript(fakeHost().host, "");

	expect(emitted).toEqual([]);
});

test("a Pi without an event bus still inserts the transcript", () => {
	const home = mkdtempSync(join(os.tmpdir(), "voice-transcript-event-legacy-"));
	const previousAgent = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = join(home, "agent");
	mkdirSync(join(home, "agent"));
	voiceExtension({
		on: () => {},
		registerCommand: () => {},
		registerShortcut: () => {},
		registerTool: () => {},
		sendUserMessage: () => {},
		exec: async () => ({ stdout: "", stderr: "", code: 0 }),
	} as unknown as ExtensionAPI);
	if (previousAgent === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previousAgent;
	rmSync(home, { recursive: true, force: true });
	const editor = fakeHost();

	const result = insertTranscript(editor.host, "the words still land");

	expect(result.mode).toBe("paste");
	expect(editor.text()).toBe("the words still land");
});
