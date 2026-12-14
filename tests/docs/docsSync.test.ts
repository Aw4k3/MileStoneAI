import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DATABASE_GROUPS,
  DOC_STATUS,
  EDGE_ENDPOINTS,
  FRONTEND_ROUTES,
  PLANNED_SPECS,
  TECHNICAL_SECTIONS_META,
} from '../../src/data/technicalDocsData.js';

const ROOT = path.resolve(process.cwd());

describe('Synchronized Technical Documentation Verification', () => {
  it('covers all 10 implemented Supabase Edge Functions accurately', () => {
    const fnDirs = fs
      .readdirSync(path.join(ROOT, 'supabase/functions'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
      .map((d) => d.name)
      .sort();

    const docSlugs = EDGE_ENDPOINTS.map((e) => e.slug).sort();
    expect(docSlugs).toEqual(fnDirs);
    expect(docSlugs).toHaveLength(10);

    for (const slug of docSlugs) {
      const entryPath = path.join(ROOT, 'supabase/functions', slug, 'index.ts');
      expect(fs.existsSync(entryPath)).toBe(true);
    }
  });

  it('references only real frontend page components and existing docs/*.md guides', () => {
    for (const route of FRONTEND_ROUTES) {
      const pageFiles = route.page.split(/[,+]/).map((s) => s.trim());
      for (const file of pageFiles) {
        const isPage = fs.existsSync(path.join(ROOT, 'src/pages', file));
        const isDocsComp = fs.existsSync(path.join(ROOT, 'src/components/docs', file));
        expect(isPage || isDocsComp, `Missing UI file referenced in docs: ${file}`).toBe(true);
      }
    }

    const migrationsSql = fs
      .readdirSync(path.join(ROOT, 'supabase/migrations'))
      .filter((f) => f.endsWith('.sql'))
      .map((f) => fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8'))
      .join('\n');

    for (const grp of DATABASE_GROUPS) {
      for (const tbl of grp.tables) {
        const names = tbl.name.split('&').map((s) => s.trim());
        for (const name of names) {
          expect(
            migrationsSql.includes(`public.${name}`),
            `Documented table not found in SQL migrations: ${name}`
          ).toBe(true);
        }
      }
    }

    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const docLinkMatches = [...readme.matchAll(/\(docs\/([A-Z0-9_]+\.md)\)/g)].map((m) => m[1]);
    expect(docLinkMatches.length).toBeGreaterThanOrEqual(11);
    for (const mdFile of docLinkMatches) {
      expect(fs.existsSync(path.join(ROOT, 'docs', mdFile)), `Missing linked guide: docs/${mdFile}`).toBe(true);
    }
  });

  it('clearly separates Implemented architecture from all 6 Planned (A-F) future specs', () => {
    const implementedSections = TECHNICAL_SECTIONS_META.filter((s) => s.status === DOC_STATUS.IMPLEMENTED);
    const plannedSections = TECHNICAL_SECTIONS_META.filter((s) => s.status === DOC_STATUS.PLANNED);
    expect(implementedSections.length).toBe(11);
    expect(plannedSections.length).toBe(1);

    expect(PLANNED_SPECS.map((p) => p.code)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    for (const spec of PLANNED_SPECS) {
      expect(spec.status).toBe(DOC_STATUS.PLANNED);
      expect(spec.baseline.length).toBeGreaterThan(20);
      expect(spec.proposal.length).toBeGreaterThan(20);
    }

    const roadmapMd = fs.readFileSync(path.join(ROOT, 'docs/FUTURE_ARCHITECTURE_ROADMAP.md'), 'utf8');
    for (const code of ['A', 'B', 'C', 'D', 'E', 'F']) {
      expect(roadmapMd).toContain(`## ${code}.`);
    }
  });

  it('has valid internal relative file links across all docs/*.md files', () => {
    const docsDir = path.join(ROOT, 'docs');
    const mdFiles = fs.readdirSync(docsDir).filter((f) => f.endsWith('.md'));
    expect(mdFiles).toHaveLength(11);

    for (const file of mdFiles) {
      const fullPath = path.join(docsDir, file);
      const content = fs.readFileSync(fullPath, 'utf8');
      const links = [...content.matchAll(/\]\(([^)#\s]+)(?:#[^)\s]*)?\)/g)].map((m) => m[1]);
      for (const target of links) {
        if (/^https?:\/\//.test(target)) continue;
        const resolved = path.resolve(docsDir, target);
        expect(fs.existsSync(resolved), `Broken relative link in docs/${file}: ${target}`).toBe(true);
      }
    }
  });
});
