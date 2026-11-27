import { execCommand } from "@getpaseo/plugin/server";
import {
  hashAccountKey,
  unavailable,
  windowFromUsedPct,
  type UsageReport,
  type UsageSourceRegistration,
  type UsageWindow,
} from "@getpaseo/plugin/server/usage";
import { z } from "zod";

const inputSchema = z.object({
  command: z.string().min(1),
});

const FIVE_HOURS_SECONDS = 5 * 60 * 60;
const ONE_WEEK_SECONDS = 7 * 24 * 60 * 60;
const EPOCH_ZERO_ISO = "1970-01-01T00:00:00Z";

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parsePeriod(windowName: string): {
  id: string;
  label: string;
  shortLabel?: string;
  durationSeconds?: number;
} {
  if (/five\s*hour/i.test(windowName)) {
    return {
      id: "5h",
      label: "5-hour",
      shortLabel: "5h",
      durationSeconds: FIVE_HOURS_SECONDS,
    };
  }
  if (/weekly/i.test(windowName)) {
    return {
      id: "weekly",
      label: "Weekly",
      shortLabel: "wk",
      durationSeconds: ONE_WEEK_SECONDS,
    };
  }
  return {
    id: slugify(windowName) || "window",
    label: windowName.trim(),
  };
}

function formatGroupShortName(group: string): string {
  if (/gemini/i.test(group)) return "Gemini";
  if (/claude/i.test(group) && /gpt/i.test(group)) return "Claude/GPT";
  return group.trim();
}

function parseUsageLines(stdout: string): UsageWindow[] {
  const windows: UsageWindow[] = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const parts = line.split("\t");
    if (parts.length < 4) continue;

    const [group, windowName, remainingText, resetsAtText] = parts;
    const match = remainingText.trim().match(/^(\d+(?:\.\d+)?)%$/);
    if (!match) continue;

    const remainingPct = Math.min(100, Math.max(0, Number.parseFloat(match[1])));
    const utilizationPct = Math.round((100 - remainingPct) * 100) / 100;

    const trimmedReset = resetsAtText.trim();
    const resetsAt =
      trimmedReset && trimmedReset !== EPOCH_ZERO_ISO && !Number.isNaN(Date.parse(trimmedReset))
        ? trimmedReset
        : null;

    const period = parsePeriod(windowName);
    const groupShort = formatGroupShortName(group);
    const groupSlug = slugify(group) || "default";

    windows.push(
      windowFromUsedPct({
        id: `${groupSlug}:${period.id}`,
        label: `${groupShort} (${period.label})`,
        shortLabel: period.shortLabel ? `${groupShort} ${period.shortLabel}` : groupShort,
        summary: /gemini/i.test(group),
        utilizationPct,
        durationSeconds: period.durationSeconds,
        resetsAt,
      }),
    );
  }

  return windows;
}

export const antigravityUsageSource: UsageSourceRegistration = {
  id: "antigravity",
  label: "Antigravity",
  icon: "assets/antigravity.svg",
  providers: ["antigravity"],
  input: inputSchema,

  async discover(scope) {
    if (scope.kind === "session" && scope.provider !== "antigravity") {
      return [];
    }
    const command = scope.launch?.command ?? "agy";

    return [
      {
        key: hashAccountKey(`antigravity:${command}`),
        label: "Antigravity CLI",
        harness: "Antigravity",
        provider: "antigravity",
        input: { command },
      },
    ];
  },

  async fetch(rawInput): Promise<UsageReport> {
    const { command } = inputSchema.parse(rawInput);

    try {
      const { stdout, stderr } = await execCommand(
        command,
        ["-p", "/usage", "--print-timeout", "15s"],
        { timeout: 18_000 },
      );

      const windows = parseUsageLines(stdout);
      if (windows.length === 0) {
        const detail = (stderr || stdout || "No quota rows returned by agy -p /usage").trim();
        if (/login|auth|sign\s*in|credential/i.test(detail)) {
          return unavailable({ kind: "no_quota", detail });
        }
        return { status: "error", error: detail };
      }

      return {
        status: "available",
        windows,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { status: "error", error: message };
    }
  },
};
