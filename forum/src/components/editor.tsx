"use client";

import { useEffect, useRef, useState } from "react";
import { FieldError } from "./form";

export interface EditorAttachment {
  id: number;
  filename: string;
  size: number;
  url: string;
  isImage: boolean;
  existing?: boolean;
}

const MQ_KEY = "multiquote";

export function getMultiQuote(): number[] {
  try {
    return JSON.parse(localStorage.getItem(MQ_KEY) ?? "[]") as number[];
  } catch {
    return [];
  }
}
export function setMultiQuote(ids: number[]) {
  localStorage.setItem(MQ_KEY, JSON.stringify(ids.slice(0, 10)));
  window.dispatchEvent(new Event("multiquote"));
}

const COLORS = ["red", "orange", "gold", "green", "teal", "blue", "purple", "pink", "gray"];

/** BBCode editor: toolbar, live server-rendered preview, R2 attachments and multi-quote insertion. */
export function BBEditor({
  name = "content",
  defaultValue = "",
  csrf,
  forumId,
  canUpload = false,
  maxLength,
  initialAttachments = [],
  rows = 10,
  label = "Message",
  autoFocus = false,
  required = true,
}: {
  name?: string;
  defaultValue?: string;
  csrf: string;
  forumId?: number;
  canUpload?: boolean;
  maxLength?: number;
  initialAttachments?: EditorAttachment[];
  rows?: number;
  label?: string;
  autoFocus?: boolean;
  required?: boolean;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [preview, setPreview] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [atts, setAtts] = useState<EditorAttachment[]>(initialAttachments);
  const [removed, setRemoved] = useState<number[]>([]);
  const [mqCount, setMqCount] = useState(0);
  const [len, setLen] = useState(defaultValue.length);

  useEffect(() => {
    const update = () => setMqCount(getMultiQuote().length);
    update();
    window.addEventListener("multiquote", update);
    window.addEventListener("storage", update);
    const form = ta.current?.form;
    const onReset = () => {
      setAtts([]);
      setRemoved([]);
      setTab("write");
      setLen(0);
    };
    form?.addEventListener("reset", onReset);
    return () => {
      window.removeEventListener("multiquote", update);
      window.removeEventListener("storage", update);
      form?.removeEventListener("reset", onReset);
    };
  }, []);

  const insert = (before: string, after = "", placeholder = "") => {
    const el = ta.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e, value } = el;
    const sel = value.slice(s, e) || placeholder;
    el.setRangeText(before + sel + after, s, e, "end");
    if (!value.slice(s, e) && placeholder) {
      el.selectionStart = s + before.length;
      el.selectionEnd = s + before.length + sel.length;
    }
    el.focus();
    setLen(el.value.length);
  };

  const showPreview = async () => {
    setTab("preview");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify({ content: ta.current?.value ?? "" }),
      });
      const json = (await res.json()) as { html?: string; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Preview failed");
      setPreview(json.html ?? "");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const upload = async (files: FileList | null) => {
    if (!files || !forumId) return;
    setError(null);
    for (const file of Array.from(files)) {
      setBusy(true);
      try {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("forumId", String(forumId));
        const res = await fetch("/api/attachments", { method: "POST", headers: { "x-csrf-token": csrf }, body: fd });
        const json = (await res.json()) as EditorAttachment & { error?: string };
        if (!res.ok) throw new Error(json.error ?? "Upload failed");
        setAtts((a) => [...a, json]);
      } catch (e) {
        setError(`${file.name}: ${(e as Error).message}`);
      } finally {
        setBusy(false);
      }
    }
  };

  const insertQuotes = async () => {
    const ids = getMultiQuote();
    if (!ids.length) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/quotes?ids=${ids.join(",")}`);
      const json = (await res.json()) as { bbcode?: string };
      if (json.bbcode) insert(json.bbcode);
      setMultiQuote([]);
    } finally {
      setBusy(false);
    }
  };

  const btn = "btn btn-sm min-w-8";
  const newIds = atts.filter((a) => !a.existing).map((a) => a.id);
  return (
    <div className="mb-3">
      <label htmlFor={`ed-${name}`} className="label">
        {label}
      </label>
      <div className="rounded-md border border-[var(--border)]">
        <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] bg-[var(--panel-2)] p-1.5">
          <button type="button" className={`${btn} font-bold`} title="Bold" aria-label="Bold" onClick={() => insert("[b]", "[/b]", "bold text")}>B</button>
          <button type="button" className={`${btn} italic`} title="Italic" aria-label="Italic" onClick={() => insert("[i]", "[/i]", "italic text")}>I</button>
          <button type="button" className={`${btn} underline`} title="Underline" aria-label="Underline" onClick={() => insert("[u]", "[/u]", "underlined")}>U</button>
          <button type="button" className={`${btn} line-through`} title="Strikethrough" aria-label="Strikethrough" onClick={() => insert("[s]", "[/s]", "struck")}>S</button>
          <button
            type="button"
            className={btn}
            title="Link"
            aria-label="Insert link"
            onClick={() => {
              const url = window.prompt("Link URL (https://...)");
              if (url) insert(`[url=${url}]`, "[/url]", "link text");
            }}
          >
            🔗
          </button>
          <button
            type="button"
            className={btn}
            title="Image"
            aria-label="Insert image"
            onClick={() => {
              const url = window.prompt("Image URL (https://...)");
              if (url) insert(`[img]${url}[/img]`);
            }}
          >
            🖼️
          </button>
          <button type="button" className={btn} title="Quote" aria-label="Quote" onClick={() => insert("[quote]", "[/quote]", "quoted text")}>❝</button>
          <button type="button" className={`${btn} font-mono`} title="Code" aria-label="Code block" onClick={() => insert("[code]\n", "\n[/code]", "code")}>{"</>"}</button>
          <button type="button" className={btn} title="Spoiler" aria-label="Spoiler" onClick={() => insert("[spoiler]", "[/spoiler]", "spoiler")}>👁️</button>
          <button type="button" className={btn} title="Hidden until reply" aria-label="Hide until reply" onClick={() => insert("[hide]", "[/hide]", "hidden content")}>🔒</button>
          <button type="button" className={btn} title="List" aria-label="Bulleted list" onClick={() => insert("[list]\n[*]", "\n[*]\n[/list]", "item")}>•≡</button>
          <select
            className="input w-auto py-1 text-xs"
            aria-label="Text size"
            value=""
            onChange={(e) => {
              if (e.target.value) insert(`[size=${e.target.value}]`, "[/size]", "text");
            }}
          >
            <option value="">Size</option>
            {[1, 2, 3, 4, 5, 6, 7].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select
            className="input w-auto py-1 text-xs"
            aria-label="Text color"
            value=""
            onChange={(e) => {
              if (e.target.value) insert(`[color=${e.target.value}]`, "[/color]", "text");
            }}
          >
            <option value="">Color</option>
            {COLORS.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          {mqCount > 0 && (
            <button type="button" className="btn btn-sm" onClick={insertQuotes} disabled={busy}>
              Insert {mqCount} quote{mqCount === 1 ? "" : "s"}
            </button>
          )}
          <div className="ml-auto flex gap-1" role="tablist">
            <button type="button" role="tab" aria-selected={tab === "write"} className={`btn btn-sm ${tab === "write" ? "btn-primary" : ""}`} onClick={() => setTab("write")}>
              Write
            </button>
            <button type="button" role="tab" aria-selected={tab === "preview"} className={`btn btn-sm ${tab === "preview" ? "btn-primary" : ""}`} onClick={showPreview}>
              Preview
            </button>
          </div>
        </div>
        <textarea
          ref={ta}
          id={`ed-${name}`}
          name={name}
          defaultValue={defaultValue}
          rows={rows}
          maxLength={maxLength}
          required={required}
          autoFocus={autoFocus}
          onChange={(e) => setLen(e.target.value.length)}
          aria-describedby={`${name}-error`}
          className={`block w-full resize-y bg-transparent p-3 font-mono text-sm outline-none ${tab === "preview" ? "hidden" : ""}`}
        />
        {tab === "preview" && (
          <div className="bbcode min-h-40 p-3 text-sm" aria-live="polite">
            {busy ? <span className="muted">Rendering...</span> : <div dangerouslySetInnerHTML={{ __html: preview || '<span class="muted">Nothing to preview.</span>' }} />}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-3 py-1.5 text-xs muted">
          <span>BBCode supported · [hide] content is shown only to members who reply</span>
          {maxLength && (
            <span>
              {len}/{maxLength}
            </span>
          )}
        </div>
      </div>
      <FieldError name={name} />
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-500">
          {error}
        </p>
      )}

      {canUpload && forumId && (
        <div className="mt-2 space-y-2">
          <label className="btn btn-sm cursor-pointer">
            📎 Attach files
            <input type="file" multiple className="sr-only" onChange={(e) => (upload(e.target.files), (e.target.value = ""))} disabled={busy} />
          </label>
          {atts.length > 0 && (
            <ul className="space-y-1 text-sm">
              {atts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2">
                  <span>{a.isImage ? "🖼️" : "📄"}</span>
                  <a className="link" href={a.url} target="_blank" rel="noreferrer">
                    {a.filename}
                  </a>
                  <span className="muted text-xs">{Math.ceil(a.size / 1024)} KB</span>
                  <button type="button" className="btn btn-sm" onClick={() => insert(a.isImage ? `[img]${a.url}[/img]` : `[url=${a.url}]${a.filename}[/url]`)}>
                    Insert
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setAtts((x) => x.filter((y) => y.id !== a.id));
                      if (a.existing) setRemoved((r) => [...r, a.id]);
                    }}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <input type="hidden" name="attachmentIds" value={newIds.join(",")} />
      <input type="hidden" name="removeAttachmentIds" value={removed.join(",")} />
    </div>
  );
}
