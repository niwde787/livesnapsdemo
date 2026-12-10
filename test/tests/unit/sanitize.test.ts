// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sanitizeIconSheet, sanitizeLogoSvg, parseSimpleMarkdown } from '../../utils';

describe('SEC-06: custom icon sheet sanitizing', () => {
  it('keeps every icon in the default sheet', () => {
    const sheet = readFileSync('public/icons/icons.svg', 'utf8');
    const clean = sanitizeIconSheet(sheet);
    const count = (s: string, re: RegExp) => (s.match(re) || []).length;
    expect(clean.length).toBeGreaterThan(0);
    expect(count(clean, /<symbol\b/g)).toBe(count(sheet, /<symbol\b/g));
    expect(count(clean, /<path\b/g)).toBe(count(sheet, /<path\b/g));
    const ids = [...sheet.matchAll(/<symbol[^>]*\sid="([^"]+)"/g)].map(m => m[1]);
    for (const id of ids) expect(clean).toContain(`id="${id}"`);
  });
  it('removes scripts, event handlers and foreignObject', () => {
    const evil = '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="x" onload="alert(1)"><script>alert(2)</script><path d="M0 0" onclick="alert(3)"/><foreignObject><img src=x onerror=alert(4)></foreignObject></symbol></svg>';
    const clean = sanitizeIconSheet(evil);
    expect(clean).toContain('<symbol');
    expect(clean).not.toMatch(/onload|onclick|onerror|<script|foreignObject|alert/i);
  });
  it('rejects input that is not an SVG', () => {
    expect(sanitizeIconSheet('<img src=x onerror=alert(1)>')).toBe('');
    expect(sanitizeIconSheet('')).toBe('');
  });
});

describe('SEC-16: AI markdown is limited to simple formatting', () => {
  it('keeps bold and lists, drops links, images and styles', () => {
    const html = parseSimpleMarkdown('**Big** win\n1. Run more\n2. Tackle better\n<a href="https://evil">x</a><img src=x><span style="color:red">s</span>');
    expect(html).toContain('<strong>Big</strong>');
    expect(html).toContain('<ol><li>Run more</li><li>Tackle better</li></ol>');
    expect(html).not.toMatch(/<a |<img|style=/);
  });
});

describe('W3-R-08: internal references kept, outside references removed', () => {
  it('keeps <use href="#id"> and url(#grad); drops external href and url(https://…)', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"/></defs>' +
      '<symbol id="a"><path d="M0 0" fill="url(#g)"/></symbol>' +
      '<symbol id="b"><use href="#a"/><use href="https://evil.example/x.svg#a"/><path d="M1 1" style="fill:url(https://evil.example/t)"/></symbol></svg>';
    const clean = sanitizeIconSheet(svg);
    expect(clean).toContain('href="#a"');
    expect(clean).toContain('fill="url(#g)"');
    expect(clean).not.toContain('evil.example');
  });
  it('rejects oversized sheets (keeps the profile doc small)', () => {
    expect(sanitizeIconSheet('<svg>' + ' '.repeat(300_001) + '</svg>')).toBe('');
  });
});

describe('W3-R-12: SVG logos keep styles and embedded images', () => {
  it('keeps <style> colours and a data: PNG, removes scripts and outside links', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
      '<style>.st0{fill:#C8102E}</style><path class="st0" d="M0 0h10v10z"/>' +
      '<image width="10" height="10" xlink:href="data:image/png;base64,iVBORw0KGgo="/>' +
      '<image href="https://evil.example/x.png"/><script>alert(1)</script>' +
      '<rect onload="alert(1)" width="1" height="1"/></svg>';
    const clean = sanitizeLogoSvg(svg);
    expect(clean).toContain('.st0{fill:#C8102E}');
    expect(clean).toContain('data:image/png;base64,iVBORw0KGgo=');
    expect(clean).not.toContain('evil.example');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onload');
  });
});
