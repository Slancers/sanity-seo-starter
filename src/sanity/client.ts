import { createClient } from "next-sanity";
import { projectId, dataset, apiVersion, isSanityConfigured } from "./env";

const sanityClient = createClient({
  // A placeholder keeps the client constructible before Sanity is connected.
  projectId: projectId || "not-configured",
  dataset,
  apiVersion,
  useCdn: true,
});

/** Empty result for a query: null for single-document queries (ending in `[0]`), [] for lists. */
const emptyResult = (query: string) => (/\]\s*\[0\]/.test(query) ? null : []);

/**
 * Queries never crash the build or a page:
 * - Before Sanity is connected, they return empty results, so the site still builds and renders
 *   (blog and case-study lists are simply empty).
 * - If Sanity is configured but unreachable (wrong project ID, missing dataset, network error),
 *   the error is logged and the query falls back to an empty result.
 */
export const client: typeof sanityClient = Object.assign(Object.create(sanityClient), {
  fetch: async (query: string, ...rest: unknown[]) => {
    if (!isSanityConfigured) return emptyResult(query);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return await (sanityClient.fetch as any)(query, ...rest);
    } catch (error) {
      console.error(
        `[sanity] Query failed, falling back to empty content. Check NEXT_PUBLIC_SANITY_PROJECT_ID and NEXT_PUBLIC_SANITY_DATASET.`,
        error instanceof Error ? error.message : error
      );
      return emptyResult(query);
    }
  },
}) as typeof sanityClient;

export { sanityClient, isSanityConfigured };
