/*
 * The files a message or a task's comment carries: where their bytes live, who they belong to, and
 * what the agent that reads them is told.
 *
 * A file arrives a chunk at a time (`conversations.attach`, `tasks.attach`), because a phone sends
 * a screenshot over a link that drops: chunks are staged under
 * `<data dir>/attachments/.incoming/<upload id>/<index>`, and the last one makes the file — one
 * pass to count its bytes and hash them, one write under
 * `<data dir>/attachments/<owner>/<id>-<name>`, one row. So the catalogue is the database and the
 * bytes are a file on disk: a reader streams one from disk (`http.ts`) and nothing holds twenty
 * megabytes in a string.
 *
 * An upload belongs to the conversation or the task it was made for — one of `conversation_id` and
 * `task_id`, a foreign key either way, so a place that goes takes its rows with it — and `sent`
 * says whether a message carries it yet: taking a file out of a draft drops it, a draft nobody
 * sends is swept, and a file never moves to another owner, which is what makes its id safe to hand
 * to an agent. A file's own row is what says it is still wanted (`sweep`), so no delete path has
 * to remember it.
 *
 * Two owners, one module: eta's client asks the same three questions of a message's file and a
 * comment's (`attach`, `unattach`, `attachment`), and a second copy of the chunking, the limits and
 * the staging would be a second place for them to drift apart.
 */
import type { AttachmentView } from "@eta/client-contracts";
import {
  ATTACH_CHUNK_BYTES,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
} from "@eta/client-contracts";
import { createHash } from "node:crypto";
import {
  appendFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { newId, type Row, type Store } from "./store";
import { Refusal } from "./wire";

/** Who a file was uploaded for: the conversation of a message, or the task of a comment. */
export interface AttachmentOwner {
  kind: "conversation" | "task";
  id: string;
}

/** The directory of one place's files: a conversation's id, or `task-<task id>`. */
export function ownerDir(owner: AttachmentOwner): string {
  return owner.kind === "task" ? `task-${owner.id}` : owner.id;
}

/** One chunk of a file on its way: the wire's `attach`, less the owner. */
export interface AttachmentChunk {
  /** The client's own id for the upload, which becomes the attachment's id. */
  uploadId: string;
  name: string;
  contentType?: string | undefined;
  index: number;
  /** The last chunk: what makes the file. */
  last?: boolean | undefined;
  /** The chunk's bytes, in base64. */
  data: string;
}

/** How long a file uploaded into a draft that was never sent is kept before the sweep takes it. */
export const DRAFT_ATTACHMENT_TTL = 24 * 60 * 60 * 1_000;

/** The most of a name that is kept: enough to read, short enough for any file system. */
const NAME_MAX = 120;

/** The name a file is stored under: never a path, never something that hides. */
export function storedName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, "-").trim();
  const visible = cleaned.replace(/^\.+/, "");
  if (visible === "") return "file";
  // A long name is cut from the middle of its stem, never at its extension: what a file is read
  // by is often its extension (a screenshot the agent is told to open, a `.diff`, a `.log`).
  const dot = visible.lastIndexOf(".");
  const tail = dot > 0 ? visible.slice(dot) : "";
  const extension = /^\.[A-Za-z0-9]{1,11}$/.test(tail) ? tail : "";
  const stem = extension === "" ? visible : visible.slice(0, dot);
  const kept = `${stem.slice(0, NAME_MAX - extension.length)}${extension}`;
  // Dots and dashes say nothing of a file, and one that is only them would hide.
  return /^[.-]+$/.test(kept) ? "file" : kept;
}

/** A size as a sentence says it: `12 KB`, `1.4 MB`. */
export function fileSize(bytes: number): string {
  if (bytes < 1_024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1_024;
  let unit = 0;
  while (value >= 1_024 && unit < units.length - 1) {
    value /= 1_024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)} ${units[unit]}`;
}

const COLUMNS =
  "id, conversation_id, task_id, name, content_type, size, sha256, sent, created_at";

function viewOf(row: Row): AttachmentView {
  return {
    id: row.id as string,
    name: row.name as string,
    contentType: row.content_type as string,
    size: Number(row.size),
  };
}

/** The most chunks one file can have, from the two limits the client also reads. */
const MAX_CHUNKS = Math.ceil(MAX_ATTACHMENT_BYTES / ATTACH_CHUNK_BYTES) + 1;

/** An upload id as a directory name: the client's uuid, and nothing that could climb out. */
const ID = /^[A-Za-z0-9_-]{1,128}$/;

export class Attachments {
  readonly #store: Store;
  /** Where the files are: `<data dir>/attachments`, with the chunks staging beside them. */
  readonly #dir: string;
  readonly #now: () => number;

  constructor(
    store: Store,
    options: { dir: string; now?: (() => number) | undefined },
  ) {
    this.#store = store;
    this.#dir = options.dir;
    this.#now = options.now ?? Date.now;
  }

  /** Where a file's bytes are, once it has arrived: `<owner>/<id>-<name>`. */
  pathOf(owner: AttachmentOwner, id: string, name: string): string {
    return join(this.#dir, ownerDir(owner), `${id}-${storedName(name)}`);
  }

  /**
   * Where a row's file is, from the place it says it belongs to: a row names its owner in the
   * column a delete follows, so that is the column a path is built from.
   */
  #pathOf(row: Row): string {
    return this.pathOf(this.#ownerOf(row), row.id as string, row.name as string);
  }

  /** The place a row says it belongs to, from the column a delete follows. */
  #ownerOf(row: Row): AttachmentOwner {
    return row.task_id === null || row.task_id === undefined
      ? { kind: "conversation", id: row.conversation_id as string }
      : { kind: "task", id: row.task_id as string };
  }

  /** Whether this row is one of that place's files, and not another's. */
  #mine(row: Row, owner: AttachmentOwner): boolean {
    return owner.kind === "conversation"
      ? row.conversation_id === owner.id
      : row.task_id === owner.id;
  }

  /**
   * One chunk of a file: `null` while it is still coming, its row when this was the last chunk.
   *
   * A chunk may be sent again (a reply lost on the way back does not lose the upload): the same
   * index overwrites its staged bytes and the same file is made again, as long as no message
   * carries it yet.
   */
  async put(
    owner: AttachmentOwner,
    chunk: AttachmentChunk,
  ): Promise<AttachmentView | null> {
    if (!ID.test(chunk.uploadId))
      throw new Refusal(
        "bad_upload_id",
        "an upload id is letters, digits, dashes and underscores",
      );
    if (
      !Number.isInteger(chunk.index) ||
      chunk.index < 0 ||
      chunk.index >= MAX_CHUNKS
    )
      throw new Refusal("bad_chunk", "a chunk's index is a number from 0");
    const bytes = Buffer.from(chunk.data, "base64");
    if (bytes.byteLength > ATTACH_CHUNK_BYTES)
      throw new Refusal(
        "chunk_too_large",
        `a chunk carries at most ${fileSize(ATTACH_CHUNK_BYTES)}`,
      );
    const name = storedName(chunk.name);
    const contentType = chunk.contentType ?? "application/octet-stream";
    const earlier = this.#row(chunk.uploadId);
    if (earlier !== undefined) {
      if (Number(earlier.sent) === 1)
        throw new Refusal(
          "already_sent",
          "a message already carries this file",
        );
      if (!this.#mine(earlier, owner))
        throw new Refusal("not_yours", "this file belongs to another place");
    }
    const staging = join(this.#dir, ".incoming", chunk.uploadId);
    await mkdir(staging, { recursive: true });
    await writeFile(join(staging, String(chunk.index)), bytes);
    if (chunk.last !== true) return null;
    // The file is whole: its chunks in order, counted and hashed as they are put together under
    // the name it will keep. A chunk that is not there is a file that is not whole: the ones that
    // arrived stay staged, and the upload goes on when the missing one is sent again.
    const id = chunk.uploadId;
    const path = this.pathOf(owner, id, name);
    // A chunk sent again makes the file again; a name of its own for the making means two of them
    // in flight at once put their own bytes together instead of into one another's file.
    const part = `${path}.${newId()}.part`;
    await mkdir(join(this.#dir, ownerDir(owner)), { recursive: true });
    const hash = createHash("sha256");
    let size = 0;
    try {
      for (let index = 0; ; index++) {
        let bytes: Buffer;
        try {
          bytes = await readFile(join(staging, String(index)));
        } catch {
          if (index === 0)
            throw new Refusal(
              "missing_chunks",
              "no chunk of this file arrived",
            );
          if (index <= chunk.index)
            throw new Refusal(
              "missing_chunks",
              `chunk ${index} of this file did not arrive; send it again`,
              { index },
            );
          break;
        }
        size += bytes.byteLength;
        if (size > MAX_ATTACHMENT_BYTES)
          throw new Refusal(
            "file_too_large",
            `a file carried by a message is at most ${fileSize(MAX_ATTACHMENT_BYTES)}`,
          );
        hash.update(bytes);
        await appendFile(part, bytes);
      }
      await rename(part, path);
    } catch (error) {
      // What was being put together is not a file: the chunks stay staged, and the next attempt
      // starts from them.
      await rm(part, { force: true });
      // The chunks of a file that is already made are gone, because a last chunk that arrived
      // once is sent again (its reply was lost on the way back, or two of them raced): the answer
      // is the file, not a complaint about bytes that are already in it.
      const made = this.#row(id);
      if (
        error instanceof Refusal &&
        error.problem.code === "missing_chunks" &&
        made !== undefined &&
        Number(made.sent) === 0
      )
        return viewOf(made);
      throw error;
    }
    await rm(staging, { recursive: true, force: true });
    const view: AttachmentView = { id, name, contentType, size };
    this.#store.transaction(() => {
      this.#store.run(
        "INSERT INTO attachment (id, conversation_id, task_id, name, content_type, size, sha256, sent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, content_type = excluded.content_type, size = excluded.size, sha256 = excluded.sha256",
        id,
        owner.kind === "conversation" ? owner.id : null,
        owner.kind === "task" ? owner.id : null,
        name,
        contentType,
        size,
        hash.digest("hex"),
        this.#now(),
      );
    });
    return view;
  }

  /** Takes back a file no message carries yet. False when there is none to take back. */
  async drop(owner: AttachmentOwner, id: string): Promise<boolean> {
    const row = this.#row(id);
    if (row === undefined || Number(row.sent) === 1 || !this.#mine(row, owner))
      return false;
    this.#store.run("DELETE FROM attachment WHERE id = ?", id);
    await this.#discard(owner, id, row.name as string);
    return true;
  }

  /**
   * The files one message or comment carries, in the order they were named: refused when one is
   * unknown, another place's, or a message's already.
   *
   * Call it inside the write that records them: a send that fails leaves its files unsent, and the
   * same ids can be sent again.
   */
  claim(owner: AttachmentOwner, ids: readonly string[]): AttachmentView[] {
    return this.#store.transaction(() => this.#claimed(owner, ids));
  }

  #claimed(owner: AttachmentOwner, ids: readonly string[]): AttachmentView[] {
    const wanted = [...new Set(ids)];
    if (wanted.length > MAX_ATTACHMENTS)
      throw new Refusal(
        "too_many_files",
        `a message carries at most ${MAX_ATTACHMENTS} files`,
      );
    const views = wanted.map((id) => {
      const row = this.#row(id);
      if (row === undefined || !this.#mine(row, owner))
        throw new Refusal(
          "unknown_attachment",
          "there is no such file to send",
          {
            id,
          },
        );
      if (Number(row.sent) === 1)
        throw new Refusal(
          "already_sent",
          "a message already carries this file",
          {
            id,
          },
        );
      return viewOf(row);
    });
    for (const view of views)
      this.#store.run("UPDATE attachment SET sent = 1 WHERE id = ?", view.id);
    return views;
  }

  /**
   * One file, by id — a draft's as well as a message's, because a draft's picture is shown from the
   * host's copy after the app is opened again. The gate is the port's alone: this host has one
   * reader (its token already means "run commands as this user"), so a file is not scoped to a
   * conversation or a task here, and the id is the whole of what is asked.
   */
  async read(
    id: string,
  ): Promise<{ attachment: AttachmentView; path: string } | undefined> {
    const row = this.#row(id);
    if (row === undefined) return undefined;
    const path = this.#pathOf(row);
    try {
      await stat(path);
    } catch {
      return undefined;
    }
    return { attachment: viewOf(row), path };
  }

  /**
   * What an agent is told of the files a row carries: a path it can open, or — for an agent on
   * another machine, whose files are not its own — that the file could not be handed over. Said
   * either way, because a message that names a file and hands over nothing reads as one without
   * files at all.
   */
  tell(
    owner: AttachmentOwner,
    files: readonly AttachmentView[],
    onThisMachine: boolean,
  ): readonly string[] {
    return files.map((file) => {
      const what = `${file.name} (${file.contentType || "a file"}, ${fileSize(file.size)})`;
      return onThisMachine
        ? `- ${what}: open it at ${this.pathOf(owner, file.id, file.name)}`
        : `- ${what}: it stays on this host, so you cannot open it from your machine`;
    });
  }

  /** Takes one file out of disk, and its owner's directory when that was the last of it. */
  async #discard(owner: AttachmentOwner, id: string, name: string): Promise<void> {
    const dir = join(this.#dir, ownerDir(owner));
    await rm(this.pathOf(owner, id, name), { force: true });
    try {
      if ((await readdir(dir)).length > 0) return;
    } catch {
      // The directory is gone already: nothing to tidy.
      return;
    }
    await rm(dir, { recursive: true, force: true });
  }

  /**
   * Drops uploads no draft ever sent, files whose row is gone, and any staging left behind.
   * `now - older` is the cut.
   *
   * A row is what says a file is wanted: the unsent ones older than the cut go first, with their
   * bytes. Then each place's directory is read against the catalogue — a `<id>-<name>` no row
   * spells is a file whose owner was deleted (a conversation, a task, and its row with it), and a
   * `.part` is a making that stopped — and either is taken once it is older than the cut. A file
   * a row still names stays, carried by a message or waiting in a draft.
   */
  async sweep(older: number = DRAFT_ATTACHMENT_TTL): Promise<number> {
    const cut = this.#now() - older;
    const rows = this.#store.all<Row>(
      "SELECT id, conversation_id, task_id, name FROM attachment WHERE sent = 0 AND created_at < ?",
      cut,
    );
    for (const row of rows) {
      this.#store.run("DELETE FROM attachment WHERE id = ?", row.id as string);
      await this.#discard(
        this.#ownerOf(row),
        row.id as string,
        row.name as string,
      );
    }
    // A file nothing names has no delete path to ride on: the rows went with the place, and the
    // bytes stayed. The catalogue is the whole of what says a file is wanted, so the sweep is
    // what takes the rest.
    let places: string[] = [];
    try {
      places = await readdir(this.#dir);
    } catch {
      places = [];
    }
    for (const place of places) {
      if (place === ".incoming") continue;
      const dir = join(this.#dir, place);
      let names: string[] = [];
      try {
        names = await readdir(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        const wanted =
          !name.endsWith(".part") &&
          this.#store.value<number>(
            "SELECT 1 FROM attachment WHERE id || '-' || name = ?",
            name,
          ) !== undefined;
        if (wanted) continue;
        try {
          const info = await stat(join(dir, name));
          if (info.mtimeMs < cut) await rm(join(dir, name), { force: true });
        } catch {
          // Gone already: nothing to sweep.
        }
      }
      try {
        if ((await readdir(dir)).length === 0)
          await rm(dir, { recursive: true, force: true });
      } catch {
        // Gone already: nothing to tidy.
      }
    }
    // Chunks that never became a file: a host stopped mid-upload leaves these.
    let staged: string[] = [];
    try {
      staged = await readdir(join(this.#dir, ".incoming"));
    } catch {
      staged = [];
    }
    for (const upload of staged) {
      const dir = join(this.#dir, ".incoming", upload);
      try {
        const info = await stat(dir);
        if (info.mtimeMs < cut) await rm(dir, { recursive: true, force: true });
      } catch {
        // Gone already: nothing to sweep.
      }
    }
    return rows.length;
  }

  #row(id: string): Row | undefined {
    return this.#store.get<Row>(
      `SELECT ${COLUMNS} FROM attachment WHERE id = ?`,
      id,
    );
  }
}
