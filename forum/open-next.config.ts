import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Every page in the forum is dynamic (session-aware), so no incremental cache is configured.
export default defineCloudflareConfig({});
