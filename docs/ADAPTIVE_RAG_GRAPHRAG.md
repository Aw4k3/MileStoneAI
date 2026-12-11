# Adaptive Hybrid RAG & Knowledge Graph Retrieval (GraphRAG)

> Implemented in **Phases 3–4** on a `100% Free & Open-Source Stack` (PostgreSQL 17 `pgvector` HNSW + generated `tsvector` GIN + relational Graph adjacency tables — zero external vector DB or paid Neo4j instance required).

---

## 1. Document Ingestion & Multi-Strategy Chunking

Implemented across [`_shared/core/rag/ingestion.ts`](../supabase/functions/_shared/core/rag/ingestion.ts), [`_shared/core/rag/chunking.ts`](../supabase/functions/_shared/core/rag/chunking.ts), and `ingestDocumentWorkflow()` in [`_shared/services/ragService.ts`](../supabase/functions/_shared/services/ragService.ts):

### A. Ingestion Lifecycle
1. **Normalization & Hashing:** `normalizeDocumentText()` cleans whitespace/line endings per `DocumentSourceType` (`markdown`, `text`, `code`, `json`, `csv`, `url`, `roadmap_note`, `upload`) and computes Web Crypto SHA-256 `contentHash` (`sha256Hex()`).
2. **Deduplication & Versioning:** Identical `content_hash` values per user short-circuit deduplication (`deduplicated: true`), while edited documents sharing a title increment `version` monotonically in `public.knowledge_documents`.
3. **Chunk Embeddings (`gemini-embedding-001`):** Active embeddings use `gemini-embedding-001` (`batchEmbedContents` up to 50 chunks/call, L2-normalized `vector(768)` stored in `public.knowledge_chunks`), degrading cleanly to lexical FTS indexing if embeddings are unavailable or rate-limited.

### B. 4 Configurable Chunking Strategies (`ChunkingMode`)

| Strategy | When Selected (`selectChunkingStrategy`) | Structural Guarantees |
|---|---|---|
| `structure_aware` | `markdown`, `code`, documents with headings (`#`), fenced code blocks (` ``` `), or `[Page N]` markers | Preserves heading hierarchy (`sectionTitle`), never splits mid-code-fence, links `parentChunkIndex`, retains `pageNumber` & `contentType` |
| `semantic` | Multi-paragraph long prose (`>= 4` paragraphs, `>= 1200` chars, non-CSV/JSON) | Splits at paragraph coherence shifts instead of fixed character boundaries |
| `recursive` | General fallback for mixed text | Splits hierarchically (`\n\n` -> `\n` -> sentence -> space) within char/token limits |
| `fixed_overlap` | Explicit caller override or baseline comparisons | Fixed-size windows with deterministic character overlap |

---

## 2. Adaptive Query Classification & Hybrid Retrieval

[`_shared/core/rag/queryRouter.ts`](../supabase/functions/_shared/core/rag/queryRouter.ts) classifies each query before touching storage (`classifyRetrievalIntent()`):

| Query Intent | Trigger Pattern Examples | Selected Strategy | Rationale |
|---|---|---|---|
| `conversational` | `"thanks"`, `"sounds good"` | `direct` | Skips vector/FTS lookup completely (`0` retrieval tokens/latency) |
| `exact_factual` | Backticks `` `fn` ``, `ERR_*`, HTTP codes, snake/CamelCase | `lexical` | Targets exact keyword/symbol matches via Postgres GIN `tsvector` (`hybrid_search_chunks(..., 'lexical')`) |
| `relational` | `"relate"`, `"connect"`, `"depends on"`, `"pathway between"` | `graph` (`graphHint: true`) | Triggers recursive multi-hop GraphRAG traversal paired with hybrid chunk support |
| `conceptual` | `"explain"`, `"compare"`, `"trade-off"` | `dense_vector` | Uses 768-dim cosine HNSW semantic similarity |
| `ambiguous` / `general_kb` | Short unanchored queries (`<= 5` words) or broad topics | `hybrid` | Fuses dense vector + lexical FTS via Reciprocal Rank Fusion (RRF) + query expansion |

---

## 3. Graph-Enhanced Retrieval (GraphRAG)

[`_shared/core/rag/graphExtractor.ts`](../supabase/functions/_shared/core/rag/graphExtractor.ts) and [`_shared/core/rag/graphRetriever.ts`](../supabase/functions/_shared/core/rag/graphRetriever.ts) populate relational Postgres tables [`20261211020000_graph_rag.sql`](../supabase/migrations/20261211020000_graph_rag.sql):

- **Canonical Entities (`public.knowledge_entities`):** Deduplicates normalized symbols/concepts across multiple uploaded documents (`mention_count` incremented automatically).
- **Directed Typed Relationships (`public.knowledge_relationships`):** Captures typed edges (`USES`, `DEPENDS_ON`, `IMPLEMENTS`, `ENFORCES`, `CONNECTS_TO`, `PART_OF`, `MITIGATES`, `RELATES_TO`, `CO_OCCURS`) plus supporting `evidence_excerpt` and `chunk_id`.
- **Multi-Hop Traversal:** `traverse_knowledge_graph()` SQL recursive CTE (cycle-guarded `visited_ids`, up to 3 hops) and mirrored in-memory BFS (`traverseGraphInMemory()`) pull cross-document bridge chunks and emit `<knowledge_graph_paths untrusted_data="true">` reasoning chains into Mentor prompts.

---

## 4. Reranking, Quality Gate & Citation Construction

Implemented in [`_shared/core/rag/reranker.ts`](../supabase/functions/_shared/core/rag/reranker.ts):

1. **MMR Diversity Reranking (`rerankAndFilterChunks`):** Balances query relevance against inter-chunk redundancy (`lambda = 0.76`), boosting multi-hop GraphRAG bridge passages cleanly.
2. **Confidence Evaluation & Fallback (`evaluateRetrievalQuality`):** Scores `topScore`, `avgTop3`, `lexicalCoverage`, and `graphPathCount`. If confidence falls below `minConfidence` (`0.34`), `AdaptiveRetriever` automatically widens to multi-query `hybrid` + Graph traversal (and optional Lite LLM query rewrite).
3. **Strict Abstention & Grounded Context (`assembleGroundedContext`):** If confidence remains insufficient after fallback, `insufficientEvidence = true` instructs the Mentor never to fabricate `[n]` citations. Otherwise chunks are de-duplicated inside the query's complexity token budget, labeled `[1]..[N]`, wrapped inside `<retrieved_context untrusted_data="true">`, and logged to `public.retrieval_events`.
