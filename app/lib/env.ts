// Pure configuration checks, kept apart from env.server.ts (which runs them
// at import) so they can be unit tested against any environment object.

export type Env = Record<string, string | undefined>;

export const REQUIRED_VARS = [
  "SHOPIFY_API_KEY",
  "SHOPIFY_API_SECRET",
  "SCOPES",
  "SHOPIFY_APP_URL",
  "DATABASE_URL",
] as const;

export const BOOLEAN_FLAGS = ["BILLING_ENABLED", "BILLING_TEST"] as const;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Reads an on/off flag. Unset or blank means "not set" (undefined); `true`
 * and `false` are accepted in any case with surrounding whitespace; anything
 * else (`1`, `yes`, a typo) is null so the caller can refuse it instead of
 * quietly treating it as false.
 */
export function parseBooleanFlag(value: string | undefined): boolean | undefined | null {
  const normalized = value?.trim().toLowerCase();

  if (!normalized) {
    return undefined;
  }

  if (normalized === "true") {
    return true;
  }

  if (normalized === "false") {
    return false;
  }

  return null;
}

/** Splits SCOPES the way the Shopify package does: commas, trimmed, no blanks. */
export function parseScopes(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((scope) => scope.trim())
    .filter((scope) => scope.length > 0);
}

function appUrlProblem(value: string): string | null {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    return `SHOPIFY_APP_URL must be an absolute URL such as https://my-app.example.com (got "${value}").`;
  }

  if (url.protocol === "https:") {
    return null;
  }

  if (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname)) {
    return null;
  }

  return `SHOPIFY_APP_URL must use https (http is allowed only for localhost); got "${value}".`;
}

/**
 * Returns every configuration problem found, or an empty list. Messages name
 * the variable and never echo a secret's value.
 */
export function validateEnv(env: Env): string[] {
  const problems: string[] = [];
  const missing = REQUIRED_VARS.filter((name) => !env[name]?.trim());

  if (missing.length > 0) {
    problems.push(
      `Missing required environment variable(s): ${missing.join(", ")}. Copy .env.example to .env and fill in real values.`,
    );
  }

  const appUrl = env.SHOPIFY_APP_URL?.trim();

  if (appUrl) {
    const problem = appUrlProblem(appUrl);

    if (problem) {
      problems.push(problem);
    }
  }

  if (env.SCOPES?.trim() && parseScopes(env.SCOPES).length === 0) {
    problems.push("SCOPES must list at least one access scope, for example read_products.");
  }

  for (const name of BOOLEAN_FLAGS) {
    if (parseBooleanFlag(env[name]) === null) {
      problems.push(`${name} must be true or false, or left unset; got "${env[name]}".`);
    }
  }

  return problems;
}

export function assertValidEnv(env: Env): void {
  const problems = validateEnv(env);

  if (problems.length > 0) {
    throw new Error(`Invalid configuration:\n- ${problems.join("\n- ")}`);
  }
}
