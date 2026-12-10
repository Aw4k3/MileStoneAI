import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BLUEPRINT_MODEL,
  DEFAULT_CHAT_MODEL,
  DEFAULT_EMBEDDING_MODEL,
  DefaultModelRouter,
  MODEL_CATALOG,
  RETIRED_MODELS,
  buildRouterOverridesFromEnv,
  classifyQueryComplexity,
} from '../../supabase/functions/_shared/core/models.ts';

describe('Model Catalog & DefaultModelRouter', () => {
  it('excludes retired 2.0/2.5 and text-embedding-004 models cleanly', () => {
    const router = new DefaultModelRouter();
    expect(router.isRetired('gemini-2.5-flash')).toBe(true);
    expect(router.isRetired('models/gemini-2.0-flash')).toBe(true);
    expect(router.isRetired('text-embedding-004')).toBe(true);
    expect(router.isRetired(DEFAULT_BLUEPRINT_MODEL)).toBe(false);
    expect(router.isRetired(DEFAULT_EMBEDDING_MODEL)).toBe(false);

    const catalogIds = new Set(MODEL_CATALOG.map((m) => m.id));
    for (const retired of RETIRED_MODELS) {
      expect(catalogIds.has(retired)).toBe(false);
    }
  });

  it('drops retired preferred model and falls back cleanly with transparent reason', () => {
    const router = new DefaultModelRouter();
    const res = router.selectModels({
      task: 'blueprint_compile',
      preferredModel: 'gemini-2.5-flash',
    });

    expect(res.models[0]).toBe(DEFAULT_BLUEPRINT_MODEL);
    expect(res.models).not.toContain('gemini-2.5-flash');
    expect(res.selectionReason).toContain('skipped_retired=gemini-2.5-flash');
  });

  it('supports tier/complexity routing and environment overrides', () => {
    const overrides = buildRouterOverridesFromEnv({
      MILESTONE_DEFAULT_MODEL: 'gemini-3.8-flash',
      MILESTONE_CHAT_MODEL: 'gemini-flash-latest',
      MILESTONE_DISABLED_MODELS: 'gemini-3.5-flash',
    });
    const router = new DefaultModelRouter(overrides);

    const compileSelection = router.selectModels({ task: 'blueprint_compile' });
    expect(compileSelection.primaryModel).toBe('gemini-3.8-flash');
    expect(compileSelection.models).not.toContain('gemini-3.5-flash');

    const chatSelection = router.selectModels({ task: 'mentor_chat' });
    expect(chatSelection.primaryModel).toBe('gemini-flash-latest');

    const complexSelection = router.selectModels({
      task: 'micro_quiz',
      complexity: 'complex',
    });
    expect(complexSelection.primaryModel).toBe('gemini-3.1-pro-preview');

    const defaultRouter = new DefaultModelRouter();
    expect(defaultRouter.selectModels({ task: 'mentor_chat' }).primaryModel).toBe(
      DEFAULT_CHAT_MODEL
    );
  });

  it('honors singleModel pin when valid and non-retired', () => {
    const router = new DefaultModelRouter();
    const pinned = router.selectModels({
      task: 'title_generation',
      preferredModel: 'gemini-3.5-flash-lite',
      singleModel: true,
    });
    expect(pinned.models).toEqual(['gemini-3.5-flash-lite']);
  });

  it('classifies query complexity and applies eco/pro routingModes with tuned output limits', () => {
    expect(classifyQueryComplexity('What is CORS?')).toBe('simple');
    expect(
      classifyQueryComplexity(
        'Compare Raft vs Paxos under asymmetric network partitions and refactor this code:\n```ts\nasync function vote() {}\n```'
      )
    ).toBe('complex');

    const router = new DefaultModelRouter();
    const eco = router.selectModels({
      task: 'mentor_chat',
      routingMode: 'eco',
      complexity: 'simple',
    });
    expect(eco.primaryModel).toBe('gemini-3.5-flash-lite');
    expect(eco.maxOutputTokens).toBe(1024);

    const pro = router.selectModels({
      task: 'mentor_chat',
      routingMode: 'pro',
      complexity: 'complex',
    });
    expect(pro.primaryModel).toBe('gemini-3.1-pro-preview');
    expect(pro.maxOutputTokens).toBe(2560);
  });
});
