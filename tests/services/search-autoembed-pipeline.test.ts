/**
 * Pipeline shape of the two $vectorSearch paths (ADR-010).
 *
 * Auto-embedding cannot run on a local cluster without a Voyage key, so these
 * tests record the pipeline handed to the driver instead of running it. That is
 * a deliberate exception to the real-database rule in CONTRIBUTING.md; the
 * manual cases use the same fake so both shapes are compared alike.
 * Expected stages follow the $vectorSearch reference: `query: { text }` for an
 * autoEmbed index, `queryVector` for a vector index, never both.
 * https://www.mongodb.com/docs/vector-search/query/aggregation-stages/vector-search-stage/
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { ObjectId, type Db, type Document } from "mongodb";
import { semanticSearch } from "../../src/services/search";
import { hybridSearch } from "../../src/services/search-hybrid";
import { resetSearchModeCache } from "../../src/lib/search-mode";
import { generateEmbedding } from "../../src/lib/voyage";

vi.mock("../../src/lib/voyage", () => ({
  generateEmbedding: vi.fn(async () => [0.1, 0.2, 0.3]),
}));

const teamId = new ObjectId();

function recordingDb(searchIndexNames: string[]) {
  const pipelines: Document[][] = [];
  const collection = {
    listSearchIndexes: () => ({
      toArray: async () => searchIndexNames.map((name) => ({ name, status: "READY" })),
    }),
    aggregate: (pipeline: Document[]) => {
      pipelines.push(pipeline);
      return { toArray: async () => [] };
    },
  };
  return { db: { collection: () => collection } as unknown as Db, pipelines };
}

const options = {
  teamId,
  query: "schema design",
  limit: 5,
  assetType: "skill" as const,
  publishedOnly: true,
};

const filter = { teamId, type: "skill", isPublished: true };

describe("$vectorSearch pipeline shape", () => {
  beforeEach(() => {
    resetSearchModeCache();
    vi.mocked(generateEmbedding).mockClear();
  });

  describe("auto-embedding index", () => {
    const indexes = ["assets_vector", "assets_autoembed"];

    it("semanticSearch sends the text as query.text", async () => {
      const { db, pipelines } = recordingDb(indexes);

      await semanticSearch(db, options);

      expect(pipelines[0][0]).toStrictEqual({
        $vectorSearch: {
          index: "assets_autoembed",
          path: "searchText",
          query: { text: "schema design" },
          numCandidates: 50,
          limit: 5,
          filter,
        },
      });
      expect(generateEmbedding).not.toHaveBeenCalled();
    });

    it("hybridSearch sends the text as query.text inside $rankFusion", async () => {
      const { db, pipelines } = recordingDb(indexes);

      await hybridSearch(db, options);

      expect(pipelines[0][0].$rankFusion.input.pipelines.semantic).toStrictEqual([
        {
          $vectorSearch: {
            index: "assets_autoembed",
            path: "searchText",
            query: { text: "schema design" },
            numCandidates: 50,
            limit: 10,
            filter,
          },
        },
      ]);
      expect(generateEmbedding).not.toHaveBeenCalled();
    });
  });

  describe("manual vector index", () => {
    const indexes = ["assets_vector"];

    it("semanticSearch still sends queryVector", async () => {
      const { db, pipelines } = recordingDb(indexes);

      await semanticSearch(db, options);

      expect(pipelines[0][0]).toStrictEqual({
        $vectorSearch: {
          index: "assets_vector",
          path: "embedding",
          queryVector: [0.1, 0.2, 0.3],
          numCandidates: 50,
          limit: 5,
          filter,
        },
      });
    });

    it("hybridSearch still sends queryVector inside $rankFusion", async () => {
      const { db, pipelines } = recordingDb(indexes);

      await hybridSearch(db, options);

      expect(pipelines[0][0].$rankFusion.input.pipelines.semantic).toStrictEqual([
        {
          $vectorSearch: {
            index: "assets_vector",
            path: "embedding",
            queryVector: [0.1, 0.2, 0.3],
            numCandidates: 50,
            limit: 10,
            filter,
          },
        },
      ]);
    });
  });
});
