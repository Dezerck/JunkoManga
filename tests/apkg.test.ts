import { describe, expect, it } from 'vitest'
import AdmZip from 'adm-zip'
import Database from 'better-sqlite3'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { guidFor, stableId, writeApkg } from '../src/main/anki/apkg'

describe('writeApkg', () => {
  it('writes a collection with model, deck, note, card and media', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apkg-test-'))
    const img = join(dir, 'a.jpg')
    writeFileSync(img, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    const out = join(dir, 'out.apkg')
    const res = writeApkg(
      {
        deckName: 'JunkoManga Test', modelName: 'JunkoManga Sentence Mining', fieldNames: ['Expression', 'ContextImage'],
        front: '{{Expression}}', back: '{{FrontSide}}<hr id=answer>{{ContextImage}}', css: '.card{}',
        notes: [{ guidSeed: 's1', fields: ['<span class="jm-target">賭郎</span>です', '<img src="junkomanga_x.jpg">'], tags: ['junkomanga'] }],
        media: [{ filename: 'junkomanga_x.jpg', path: img }]
      },
      out
    )
    expect(res).toEqual({ notes: 1, media: 1 })
    const zip = new AdmZip(out)
    expect(JSON.parse(zip.getEntry('media')!.getData().toString())).toEqual({ 0: 'junkomanga_x.jpg' })
    expect(zip.getEntry('0')!.getData()).toEqual(readFileSync(img))
    const colPath = join(dir, 'col.anki2')
    writeFileSync(colPath, zip.getEntry('collection.anki2')!.getData())
    const db = new Database(colPath, { readonly: true })
    const col = db.prepare('SELECT ver, models, decks FROM col').get() as { ver: number; models: string; decks: string }
    expect(col.ver).toBe(11)
    const model = Object.values(JSON.parse(col.models))[0] as { name: string; flds: { name: string }[] }
    expect(model.name).toBe('JunkoManga Sentence Mining')
    expect(model.flds.map((f) => f.name)).toEqual(['Expression', 'ContextImage'])
    expect(Object.values(JSON.parse(col.decks)).map((d) => (d as { name: string }).name)).toContain('JunkoManga Test')
    const note = db.prepare('SELECT guid, flds, sfld, tags FROM notes').get() as { guid: string; flds: string; sfld: string; tags: string }
    expect(note.flds.split('\x1f')[0]).toContain('賭郎')
    expect(note.sfld).toBe('賭郎です')
    expect(note.tags.trim()).toBe('junkomanga')
    expect(note.guid).toBe(guidFor('s1'))
    expect((db.prepare('SELECT count(*) n FROM cards').get() as { n: number }).n).toBe(1)
    db.close()
  })
  it('uses a given note type id so Anki maps the import onto the existing note type', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apkg-test-'))
    const out = join(dir, 'out.apkg')
    writeApkg({ modelId: 1712345678901, deckName: 'D', modelName: 'M', fieldNames: ['Expression'], front: '{{Expression}}', back: '{{FrontSide}}', css: '', notes: [{ guidSeed: 's', fields: ['x'], tags: [] }], media: [] }, out)
    const colPath = join(dir, 'col.anki2')
    writeFileSync(colPath, new AdmZip(out).getEntry('collection.anki2')!.getData())
    const db = new Database(colPath, { readonly: true })
    expect(Object.keys(JSON.parse((db.prepare('SELECT models FROM col').get() as { models: string }).models))).toEqual(['1712345678901'])
    expect((db.prepare('SELECT mid FROM notes').get() as { mid: number }).mid).toBe(1712345678901)
    db.close()
  })
  it('derives stable ids', () => {
    expect(stableId('deck:x')).toBe(stableId('deck:x'))
    expect(stableId('deck:x')).not.toBe(stableId('deck:y'))
  })
})
