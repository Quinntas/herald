import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "./db/client.ts";

/**
 * What a job scan has done so far, on disk, so one cut short by a restart goes on from there. Each
 * part of the work has its own small file: a change writes that part only, and one file damaged by
 * a power cut costs that part and nothing else.
 */

const DAY = 86_400_000;
/** After this long the listings are old enough to read again. */
const FRESH = DAY;
/** A scan that keeps bringing Herald down must not do so forever. */
const MOST_TRIES = 4;

interface Head {
  /** The settings the scan was started with. Other settings need another scan. */
  key: string;
  startedAt: number;
  tries: number;
}

const usable = (head: Head | undefined): head is Head =>
  head !== undefined && Date.now() - head.startedAt < FRESH && head.tries < MOST_TRIES;

export class Checkpoint {
  private frozen = false;

  private constructor(
    private readonly dir: string,
    readonly startedAt: number,
    /** It goes on from an earlier start. */
    readonly resumed: boolean,
  ) {}

  /** Continues the scan that was cut short, when there is one for these settings, or starts anew. */
  static open(key: string, dir = join(DATA_DIR, "scan")): Checkpoint {
    const head = read<Head>(dir, "head");
    const resumed = usable(head) && head.key === key;
    if (!resumed) rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const startedAt = resumed ? head.startedAt : Date.now();
    write(dir, "head", { key, startedAt, tries: resumed ? head.tries + 1 : 1 } satisfies Head);
    return new Checkpoint(dir, startedAt, resumed);
  }

  /** Whether a scan was cut short: "none" when there is no trace of one, "spent" to let it be. */
  static state(dir = join(DATA_DIR, "scan")): "none" | "waiting" | "spent" {
    if (!existsSync(dir)) return "none";
    return usable(read<Head>(dir, "head")) ? "waiting" : "spent";
  }

  get<T>(part: string): T | undefined {
    return read<T>(this.dir, part);
  }

  set(part: string, value: unknown) {
    if (!this.frozen) write(this.dir, part, value);
  }

  /** Herald is closing: what breaks from here on is not progress. */
  freeze() {
    this.frozen = true;
  }

  clear() {
    if (!this.frozen) rmSync(this.dir, { recursive: true, force: true });
  }
}

function read<T>(dir: string, part: string): T | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, `${part}.json`), "utf8")) as T;
  } catch {
    return undefined;
  }
}

/** Written beside and moved into place, so a stop halfway leaves the last good copy. */
function write(dir: string, part: string, value: unknown) {
  const file = join(dir, `${part}.json`);
  try {
    writeFileSync(`${file}.tmp`, JSON.stringify(value));
    renameSync(`${file}.tmp`, file);
  } catch (error) {
    // Losing a checkpoint is no reason to lose the scan.
    console.error("[herald] could not save the scan's progress", error);
  }
}
