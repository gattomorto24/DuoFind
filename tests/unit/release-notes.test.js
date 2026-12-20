// Note di rilascio: dati dentro DuoFind, unione con GitHub, testo in HTML.
import { describe, assert } from '../lib/harness.js';
import { RELEASE_NOTES } from '../../app/js/data/release-notes.js';
import { mergeReleases, liveFromGithub, notesToHtml, bundledReleases } from '../../app/js/services/release-notes.js';
import { renderReleaseNotes } from '../../app/js/ui/views/release-notes.js';

describe('Note di rilascio', (it) => {
  it('dentro DuoFind: dalla 2.0.0, dalla più nuova, con data e ora', async () => {
    const manifest = await (await fetch(new URL('../../manifest.json', import.meta.url))).json();
    const list = bundledReleases();
    assert.equal(list[0].version, manifest.version, 'c\'è la versione di questo pacchetto');
    assert.equal(list.at(-1).version, '2.0.0');
    assert.ok(list.some((r) => r.version === '2.0.3'), 'anche la 2.0.3');
    assert.equal(RELEASE_NOTES.find((r) => r.version === '2.3.1').publishedAt, '2026-12-16T17:34:57Z');
    assert.ok(list.every((r) => r.publishedAt === null || Number.isFinite(Date.parse(r.publishedAt))), 'data valida oppure null per una versione locale non pubblicata');
    assert.ok(list.every((r) => r.notes.length > 20));
  });
  it('GitHub aggiunge date e versioni nuove, ma non le vecchie', () => {
    const live = liveFromGithub([
      { tag_name: 'v2.9.0', published_at: '2027-01-02T10:00:00Z', body: '## DuoFind 2.9.0\n\n- Cosa nuova' },
      { tag_name: 'v2.3.2', published_at: '2026-12-16T20:00:00Z', body: 'altro testo' },
      { tag_name: 'v1.6.3', published_at: '2026-12-08T16:35:23Z', body: 'vecchia' },
      { tag_name: 'v3.0.0', draft: true, body: 'bozza' },
    ]);
    const merged = mergeReleases([{ version: '2.3.2', publishedAt: null, notes: 'Testo di DuoFind' }, { version: '2.0.0', publishedAt: '2026-12-08T17:23:47Z', notes: 'x' }], live);
    assert.deepEqual(merged.map((r) => r.version), ['2.9.0', '2.3.2', '2.0.0']);
    assert.equal(merged[0].notes, '- Cosa nuova', 'senza il titolo ripetuto');
    assert.equal(merged[1].publishedAt, '2026-12-16T20:00:00Z');
    assert.equal(merged[1].notes, 'Testo di DuoFind', 'il testo resta quello dentro DuoFind');
    assert.deepEqual(liveFromGithub({ message: 'rate limit' }), []);
  });
  it('testo: paragrafi, elenchi annidati, grassetto, mai HTML', () => {
    const html = notesToHtml('**Titolo** <b>no</b>\n\n- uno `cod`\n  - sotto\n- due\n\nFine');
    assert.equal(html, '<p><b>Titolo</b> &lt;b&gt;no&lt;/b&gt;</p><ul><li>uno <code>cod</code><ul><li>sotto</li></ul></li><li>due</li></ul><p>Fine</p>');
  });
  it('la pagina mostra tutte le versioni e segna quella installata', () => {
    const main = document.createElement('div');
    document.body.append(main);
    try {
      renderReleaseNotes(main);
      const cards = main.querySelectorAll('.rel-note');
      assert.equal(cards.length, bundledReleases().length);
      const card231 = main.querySelector('[data-version="2.3.1"]');
      assert.ok(/2026/.test(card231.querySelector('.rel-when').textContent), card231.querySelector('.rel-when').textContent);
      assert.ok(card231.querySelector('.rel-body li'), 'novità in elenco');
    } finally { main.remove(); }
  });
});
