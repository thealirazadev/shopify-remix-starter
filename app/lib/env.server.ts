// Fails fast at startup on missing or malformed configuration, per
// docs/architecture.md's "Required environment variables" table. The checks
// themselves live in app/lib/env.ts so they can be tested without process.env.
import { assertValidEnv } from "./env";

assertValidEnv(process.env);
