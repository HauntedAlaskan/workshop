import { z } from "zod";

export const usernameSchema = z
  .string()
  .trim()
  .min(3, "Username must be at least 3 characters.")
  .max(24, "Username must be at most 24 characters.")
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9_])?$/, "Use letters, numbers, '_', '.', '-'; start with a letter or number and do not end with '.' or '-'.");

export const emailSchema = z.string().trim().max(254).pipe(z.email("Enter a valid email address."));

export const passwordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters.")
  .max(200, "Password is too long.");

export const registerSchema = z
  .object({
    username: usernameSchema,
    email: emailSchema,
    password: passwordSchema,
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { message: "Passwords do not match.", path: ["confirm"] })
  .refine((d) => d.password.toLowerCase() !== d.username.toLowerCase(), { message: "Password cannot be your username.", path: ["password"] });

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Enter your username or email.").max(254),
  password: z.string().min(1, "Enter your password.").max(200),
});

export const idSchema = z.coerce.number().int().positive();
export const pageSchema = z.coerce.number().int().min(1).max(100000).catch(1);

export const threadTitleSchema = z.string().trim().min(3, "Title must be at least 3 characters.").max(120, "Title is too long.");
export const colorSchema = z.string().regex(/^(#[0-9a-fA-F]{6})?$/, "Use a #rrggbb color.");

/** Collects the first zod issue per field into a simple map for forms. */
export function fieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of err.issues) {
    const k = String(i.path[0] ?? "_");
    if (!out[k]) out[k] = i.message;
  }
  return out;
}
