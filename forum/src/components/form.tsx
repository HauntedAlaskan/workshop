"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";

export type FormState = {
  ok?: boolean;
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  data?: Record<string, unknown>;
} | null;

export type FormAction = (prev: FormState, form: FormData) => Promise<FormState>;

const StateCtx = createContext<{ state: FormState; version: number; pending: boolean }>({ state: null, version: 0, pending: false });
export const useFormStateCtx = () => useContext(StateCtx);

export function ActionForm({
  action,
  csrf,
  children,
  className,
  resetOnSuccess = false,
  refreshOnSuccess = true,
  id,
  encType,
  onSuccess,
}: {
  action: FormAction;
  csrf: string;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  refreshOnSuccess?: boolean;
  id?: string;
  encType?: "multipart/form-data";
  onSuccess?: (state: FormState) => void;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  const version = useRef(0);
  const router = useRouter();
  const lastState = useRef<FormState>(null);
  if (state !== lastState.current) {
    lastState.current = state;
    version.current++;
  }
  useEffect(() => {
    if (state?.ok) {
      if (resetOnSuccess) ref.current?.reset();
      onSuccess?.(state);
      if (refreshOnSuccess) router.refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  // Dispatch manually so React does not auto-reset the form (keeps user input on validation errors).
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const fd = new FormData(e.currentTarget, submitter);
    startTransition(() => formAction(fd));
  };
  return (
    <StateCtx.Provider value={{ state, version: version.current, pending }}>
      <form ref={ref} action={formAction} onSubmit={onSubmit} className={className} id={id} encType={encType}>
        <input type="hidden" name="_csrf" value={csrf} />
        <FormMessage />
        {children}
      </form>
    </StateCtx.Provider>
  );
}

export function FormMessage() {
  const { state } = useFormStateCtx();
  if (!state) return null;
  if (state.error)
    return (
      <div role="alert" className="mb-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-500">
        {state.error}
      </div>
    );
  if (state.message)
    return (
      <div role="status" className="mb-3 rounded-md border border-green-500/40 bg-green-500/10 px-3 py-2 text-sm text-green-600 dark:text-green-400">
        {state.message}
      </div>
    );
  return null;
}

export function FieldError({ name }: { name: string }) {
  const { state } = useFormStateCtx();
  const msg = state?.fieldErrors?.[name];
  if (!msg) return null;
  return (
    <p id={`${name}-error`} className="mt-1 text-xs text-red-500">
      {msg}
    </p>
  );
}

export function Field({
  name,
  label,
  type = "text",
  required,
  defaultValue,
  autoComplete,
  placeholder,
  hint,
  maxLength,
  minLength,
}: {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  defaultValue?: string | number;
  autoComplete?: string;
  placeholder?: string;
  hint?: string;
  maxLength?: number;
  minLength?: number;
}) {
  const { state } = useFormStateCtx();
  const err = state?.fieldErrors?.[name];
  return (
    <div className="mb-3">
      <label htmlFor={`f-${name}`} className="label">
        {label}
      </label>
      <input
        id={`f-${name}`}
        name={name}
        type={type}
        required={required}
        defaultValue={defaultValue}
        autoComplete={autoComplete}
        placeholder={placeholder}
        maxLength={maxLength}
        minLength={minLength}
        aria-invalid={err ? true : undefined}
        aria-describedby={err ? `${name}-error` : hint ? `${name}-hint` : undefined}
        className="input"
      />
      {hint && !err && (
        <p id={`${name}-hint`} className="muted mt-1 text-xs">
          {hint}
        </p>
      )}
      <FieldError name={name} />
    </div>
  );
}

export function SubmitButton({ children, className = "btn btn-primary", name, value, confirm }: { children: ReactNode; className?: string; name?: string; value?: string; confirm?: string }) {
  const status = useFormStatus();
  const pending = useFormStateCtx().pending || status.pending;
  return (
    <button
      type="submit"
      className={className}
      disabled={pending}
      name={name}
      value={value}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {pending ? "Working..." : children}
    </button>
  );
}

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      reset: (id?: string) => void;
      remove: (id: string) => void;
    };
    __turnstileLoading?: Promise<void>;
  }
}

function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!window.__turnstileLoading) {
    window.__turnstileLoading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("turnstile failed to load"));
      document.head.appendChild(s);
    });
  }
  return window.__turnstileLoading;
}

/** Cloudflare Turnstile widget (explicit render). Adds `cf-turnstile-response` to the form. Resets after each submit. */
export function Turnstile({ siteKey }: { siteKey?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const { version } = useFormStateCtx();
  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    loadTurnstile()
      .then(() => {
        if (cancelled || !el.current || !window.turnstile || widget.current) return;
        widget.current = window.turnstile.render(el.current, { sitekey: siteKey, theme: document.documentElement.classList.contains("dark") ? "dark" : "light" });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey]);
  useEffect(() => {
    if (version > 1 && widget.current && window.turnstile) window.turnstile.reset(widget.current);
  }, [version]);
  if (!siteKey) return null;
  return <div ref={el} className="my-3 min-h-[65px]" />;
}
